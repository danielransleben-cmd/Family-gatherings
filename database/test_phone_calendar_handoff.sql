begin;
insert into auth.users (id) values ('82951e2b-7416-4b72-ac78-80cb01b5d111'), ('82951e2b-7416-4b72-ac78-80cb01b5d112');
insert into public.family_groups (id, owner_id, name)
values ('82951e2b-7416-4b72-ac78-80cb01b5d100', '82951e2b-7416-4b72-ac78-80cb01b5d111', 'Phone handoff fixture');
insert into public.family_members (group_id, user_id)
values ('82951e2b-7416-4b72-ac78-80cb01b5d100', '82951e2b-7416-4b72-ac78-80cb01b5d111');
select set_config('test.handoff_family', '82951e2b-7416-4b72-ac78-80cb01b5d100', true);
select set_config('test.handoff_owner', '82951e2b-7416-4b72-ac78-80cb01b5d111', true);
set local role authenticated;
select set_config('request.jwt.claim.sub', '82951e2b-7416-4b72-ac78-80cb01b5d112', true);
do $$
begin
  begin
    perform public.prepare_phone_calendar_handoff(current_setting('test.handoff_family')::uuid);
    raise exception 'An outsider obtained a phone handoff';
  exception when insufficient_privilege then null;
  end;
end;
$$;
select set_config('request.jwt.claim.sub', current_setting('test.handoff_owner'), true);
select set_config('test.cancel_pair', public.prepare_phone_calendar_handoff(current_setting('test.handoff_family')::uuid), true);
select public.disconnect_calendar_sync(current_setting('test.handoff_family')::uuid);
select set_config('test.old_pair', public.prepare_phone_calendar_handoff(current_setting('test.handoff_family')::uuid), true);
select set_config('test.active_pair', public.prepare_phone_calendar_handoff(current_setting('test.handoff_family')::uuid), true);

set local role anon;
do $$
declare
  pair text := current_setting('test.active_pair');
  upload text := repeat('a', 64);
  days date[] := array[current_date + 1, current_date + 1, current_date + 2];
begin
  if has_function_privilege('anon', 'public.prepare_phone_calendar_handoff(uuid)', 'execute')
    or has_table_privilege('anon', (
      select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'private' and c.relname = 'phone_calendar_handoffs'
    ), 'select') then
    raise exception 'Anonymous users can issue or read handoffs';
  end if;
  begin
    perform public.finish_phone_calendar_handoff(current_setting('test.cancel_pair'), upload, days);
    raise exception 'Disconnect failed to revoke the pending link';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.finish_phone_calendar_handoff(current_setting('test.old_pair'), upload, days);
    raise exception 'Superseded link remained active';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.finish_phone_calendar_handoff(pair, upload, array[current_date + 200]);
    raise exception 'Out-of-window unavailable dates were accepted';
  exception when invalid_parameter_value then null;
  end;
  perform public.finish_phone_calendar_handoff(pair, upload, days);
  perform public.finish_phone_calendar_handoff(pair, upload, days);
  begin
    perform public.finish_phone_calendar_handoff(pair, repeat('b', 64), days);
    raise exception 'A used link activated a second device';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('test.handoff_owner'), true);
do $$
declare
  family uuid := current_setting('test.handoff_family')::uuid;
  days date[];
begin
  select unavailable_days into days from public.calendar_busy_snapshots where group_id = family;
  if days is distinct from array[current_date + 1, current_date + 2]
    or public.calendar_sync_status(family)->>'provider' is distinct from 'phone' then
    raise exception 'The Android picker did not connect the original account or save its dates';
  end if;
  perform public.disconnect_calendar_sync(family);
  begin
    perform public.phone_calendar_snapshot(repeat('a', 64), days);
    raise exception 'Disconnected worker could still upload';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
rollback;

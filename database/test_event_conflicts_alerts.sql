begin;
insert into auth.users (id) values
  ('19229543-522d-4c67-83da-c43a54d63001'),
  ('19229543-522d-4c67-83da-c43a54d63002'),
  ('19229543-522d-4c67-83da-c43a54d63003');
set local role authenticated;
do $$
declare
  owner_id constant uuid := '19229543-522d-4c67-83da-c43a54d63001';
  member_id constant uuid := '19229543-522d-4c67-83da-c43a54d63002';
  outside_id constant uuid := '19229543-522d-4c67-83da-c43a54d63003';
  family_id uuid;
  planned_event uuid;
  changed integer;
  invite text;
begin
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  family_id := public.create_family_group('Synthetic alert test');
  invite := public.create_family_invite(family_id);
  insert into public.events (group_id, creator_id, title, starts_at)
    values (family_id, owner_id, 'Synthetic event', now() + interval '2 days') returning id into planned_event;
  insert into public.event_proposals (group_id, event_id, starts_at, ends_at)
    values (family_id, planned_event, now() + interval '3 days', now() + interval '3 days 2 hours');

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  perform public.join_family_group(invite);
  if (select count(*) from public.event_alerts(family_id, false, true)) <> 2 then
    raise exception 'New event and proposal alerts were not available';
  end if;
  if exists (select 1 from public.event_alerts(family_id, true, false)) then
    raise exception 'A disabled planning category returned results';
  end if;
  insert into public.notification_preferences (user_id, planning) values (member_id, false);
  update public.notification_preferences set birthdays = false where user_id = member_id;
  insert into public.event_conflicts (event_id, group_id, note) values (planned_event, family_id, 'Synthetic conflict');
  if exists (select 1 from public.event_alerts(family_id, true, false)) then
    raise exception 'The reporter received their own conflict alert';
  end if;
  begin
    insert into public.event_conflicts (event_id, group_id, user_id) values (planned_event, family_id, owner_id);
    raise exception 'Member impersonated the organizer';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  if not exists (select 1 from public.event_alerts(family_id, true, false) where kind = 'conflicts')
    or not exists (select 1 from public.event_conflicts where event_id = planned_event) then
    raise exception 'Organizer cannot see a reported conflict';
  end if;
  delete from public.event_conflicts where event_id = planned_event;
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'Organizer cleared another member’s flag'; end if;
  if exists (select 1 from public.notification_preferences where user_id = member_id) then
    raise exception 'Organization membership exposed personal notification preferences';
  end if;

  perform set_config('request.jwt.claim.sub', outside_id::text, true);
  if exists (select 1 from public.event_alerts(family_id, true, true))
    or exists (select 1 from public.event_conflicts where event_id = planned_event) then
    raise exception 'Outsider can view family conflicts or planning';
  end if;

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  update public.event_conflicts set note = 'Changed' where event_id = planned_event;
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'Member cannot update their flag'; end if;
  delete from public.event_conflicts where event_id = planned_event;
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'Member cannot clear their flag'; end if;
end;
$$;
rollback;

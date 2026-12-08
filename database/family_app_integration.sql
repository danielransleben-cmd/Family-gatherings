-- Return only the names and IDs of members in the requesting user's family.
grant usage on schema private to authenticated;
create function private.family_roster(p_group uuid)
returns table(user_id uuid, display_name text)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, p.display_name
  from public.family_members m
  left join public.profiles p on p.user_id = m.user_id
  where m.group_id = p_group and exists (
    select 1 from public.family_members own
    where own.group_id = p_group and own.user_id = (select auth.uid())
  )
  order by p.display_name nulls last, m.user_id
$$;
revoke all on function private.family_roster(uuid) from public, anon, authenticated;
grant execute on function private.family_roster(uuid) to authenticated;

create function public.family_roster(p_group uuid)
returns table(user_id uuid, display_name text)
language sql stable security invoker set search_path = ''
as $$ select * from private.family_roster(p_group) $$;
revoke all on function public.family_roster(uuid) from public, anon, authenticated;
grant execute on function public.family_roster(uuid) to authenticated;

-- Save both parts of a rotation in one transaction and discard superseded shift rows.
create function public.save_work_rotation(
  p_group uuid, p_anchor date, p_rotation text[], p_timezone text, p_shifts jsonb
)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'Choose a valid time zone';
  end if;
  insert into public.work_schedules (group_id, user_id, anchor, rotation, timezone)
    values (p_group, uid, p_anchor, p_rotation, p_timezone)
    on conflict (group_id, user_id) do update
      set anchor = excluded.anchor, rotation = excluded.rotation, timezone = excluded.timezone;
  delete from public.rotation_shifts where group_id = p_group and user_id = uid;
  insert into public.rotation_shifts (group_id, user_id, cycle_day, start_minute, end_minute)
    select p_group, uid, s.cycle_day, s.start_minute, s.end_minute
    from jsonb_to_recordset(p_shifts) as s(cycle_day int, start_minute int, end_minute int)
    where s.cycle_day >= 0 and s.cycle_day < cardinality(p_rotation);
  if (select count(*) from public.rotation_shifts where group_id = p_group and user_id = uid)
    <> jsonb_array_length(p_shifts) then
    raise exception 'Shift days must belong to the rotation';
  end if;
end
$$;
revoke all on function public.save_work_rotation(uuid,date,text[],text,jsonb) from public, anon, authenticated;
grant execute on function public.save_work_rotation(uuid,date,text[],text,jsonb) to authenticated;

-- Keep the existing enrollment API while moving privileged bodies outside the Data API schema.
alter function public.create_family_group(text) set schema private;
alter function public.create_family_invite(uuid) set schema private;
alter function public.join_family_group(text) set schema private;

create function public.create_family_group(p_name text) returns uuid
language sql volatile security invoker set search_path = ''
as $$ select private.create_family_group(p_name) $$;
create function public.create_family_invite(p_group uuid) returns text
language sql volatile security invoker set search_path = ''
as $$ select private.create_family_invite(p_group) $$;
create function public.join_family_group(p_token text) returns uuid
language sql volatile security invoker set search_path = ''
as $$ select private.join_family_group(p_token) $$;

revoke all on function public.create_family_group(text), public.create_family_invite(uuid), public.join_family_group(text)
  from public, anon, authenticated;
grant execute on function public.create_family_group(text), public.create_family_invite(uuid), public.join_family_group(text)
  to authenticated;

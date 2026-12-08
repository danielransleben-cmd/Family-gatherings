-- Rollback-only integration test using synthetic users and the same roles as PostgREST.
begin;
insert into auth.users (id) values
  ('14a861ce-495e-4aab-a496-0a5abb62f001'),
  ('14a861ce-495e-4aab-a496-0a5abb62f002'),
  ('14a861ce-495e-4aab-a496-0a5abb62f003'),
  ('14a861ce-495e-4aab-a496-0a5abb62f004');

set local role authenticated;
do $$
declare
  owner_id constant uuid := '14a861ce-495e-4aab-a496-0a5abb62f001';
  guest_id constant uuid := '14a861ce-495e-4aab-a496-0a5abb62f002';
  outside_id constant uuid := '14a861ce-495e-4aab-a496-0a5abb62f003';
  family_id uuid;
  event_id uuid;
  house_id uuid;
  child_id uuid;
  plan_id uuid;
  invite text;
  affected integer;
  imported jsonb := jsonb_build_array(jsonb_build_object(
    'title', 'Synthetic calendar entry', 'all_day', true,
    'starts_at', '2026-12-17T00:00:00Z', 'ends_at', '2026-12-18T00:00:00Z',
    'calendar_import_key', repeat('a', 64)
  ));
begin
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  family_id := public.create_family_group('Synthetic family');
  insert into public.profiles values (owner_id, 'Synthetic owner');
  invite := public.create_family_invite(family_id);
  perform public.save_work_rotation(family_id, '2026-12-01', array['unavailable','available'], 'America/Chicago',
    '[{"cycle_day":0,"start_minute":1320,"end_minute":1800}]');
  begin
    perform public.save_work_rotation(family_id, '2026-12-02', array['unavailable'], 'America/Chicago',
      '[{"cycle_day":1,"start_minute":450,"end_minute":700}]');
    raise exception 'An invalid cycle day was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Shift days must belong to the rotation' then raise; end if;
  end;
  if not exists (select 1 from public.work_schedules where group_id = family_id and anchor = '2026-12-01') then
    raise exception 'Invalid shift data changed the saved rotation';
  end if;

  insert into public.events(group_id, creator_id, title)
    values (family_id, owner_id, 'Synthetic event') returning id into event_id;

  insert into public.households (group_id, manager_id, name)
    values (family_id, owner_id, 'Synthetic household') returning id into house_id;
  insert into public.dependents (household_id, group_id, display_name, birth_month, birth_day)
    values (house_id, family_id, 'Synthetic dependent', 2, 29) returning id into child_id;
  insert into public.household_budget (household_id, label, kind, monthly_cents)
    values (house_id, 'Synthetic groceries', 'expense', 30000);
  insert into public.member_birthdays (group_id, user_id, birth_month, birth_day)
    values (family_id, owner_id, 1, 1);
  insert into public.dependent_rsvps values (event_id, family_id, child_id, 'yes');
  update public.dependent_rsvps set response = 'maybe' where dependent_id = child_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Manager cannot update their dependent RSVP'; end if;

  insert into public.availability_blocks (group_id, user_id, audience, start_on, time_zone, weekend_start, weekends)
    values (family_id, owner_id, 'kids', '2026-12-01', 'America/Chicago', 5, array[1, 3, 5]::smallint[])
    returning id into plan_id;
  update public.availability_blocks set weekends = array[1, 3]::smallint[] where id = plan_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'The member could not edit their own availability'; end if;
  begin
    update public.availability_blocks set user_id = guest_id where id = plan_id;
    raise exception 'Availability ownership could be reassigned';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.availability_blocks (group_id, user_id, audience, start_on, time_zone, weekend_start, weekends)
      values (family_id, owner_id, 'kids', '2026-12-01', 'America/Chicago', 5, array[6]::smallint[]);
    raise exception 'Invalid weekend accepted';
  exception when check_violation then null;
  end;

  if public.import_calendar_events(family_id, imported) <> 1 then
    raise exception 'Calendar import did not add the event';
  end if;
  if public.import_calendar_events(family_id, imported) <> 0 then
    raise exception 'Calendar import duplicated the event';
  end if;
  if not exists (select 1 from public.events where group_id = family_id and calendar_import_key = repeat('a', 64)
    and all_day and creator_id = owner_id and status = 'confirmed') then
    raise exception 'Calendar import did not retain event dates and ownership';
  end if;

  perform set_config('request.jwt.claim.sub', outside_id::text, true);
  if exists(select 1 from public.family_roster(family_id))
    or exists(select 1 from public.events where id = event_id)
    or exists(select 1 from public.work_schedules where group_id = family_id)
    or exists(select 1 from public.rotation_shifts where group_id = family_id)
    or exists(select 1 from public.dependent_rsvps where dependent_id = child_id)
    or exists(select 1 from public.availability_blocks where id = plan_id) then
    raise exception 'Outsider can read family data';
  end if;
  begin
    perform public.save_work_rotation(family_id, '2026-12-01', array['available'], 'America/Chicago', '[]');
    raise exception 'Outsider can write family data';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.import_calendar_events(family_id, imported);
    raise exception 'Outsider can write a family calendar';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  if public.join_family_group(invite) <> family_id then raise exception 'Invite did not enroll guest'; end if;
  if (select count(*) from public.family_roster(family_id)) <> 2 then raise exception 'Roster missing family members'; end if;
  if not exists(select 1 from public.events where id = event_id) then raise exception 'Guest cannot read family event'; end if;
  if not exists(select 1 from public.rotation_shifts where group_id = family_id and end_minute = 1800) then
    raise exception 'Guest cannot see the shared overnight shift';
  end if;
  update public.events set title = 'Changed' where id = event_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Guest can edit owner event'; end if;
  insert into public.event_rsvps values (event_id, family_id, guest_id, 'yes');
  update public.event_rsvps set response = 'maybe' where user_id = guest_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Guest cannot update their RSVP'; end if;
  begin
    insert into public.event_rsvps values (event_id, family_id, owner_id, 'yes');
    raise exception 'Guest can impersonate a family member';
  exception when insufficient_privilege then null;
  end;
  if not exists(select 1 from public.availability_blocks where id = plan_id and audience = 'kids') then
    raise exception 'Guest cannot read shared availability';
  end if;
  update public.availability_blocks set weekends = array[2, 4]::smallint[] where id = plan_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Guest can edit another member’s availability'; end if;
  delete from public.availability_blocks where id = plan_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Guest can delete another member’s availability'; end if;
  begin
    insert into public.availability_blocks (group_id, user_id, audience, start_on, end_on, time_zone)
      values (family_id, owner_id, 'self', '2026-12-05', '2026-12-05', 'America/Chicago');
    raise exception 'Guest can impersonate a member when adding availability';
  exception when insufficient_privilege then null;
  end;
  insert into public.availability_blocks (group_id, user_id, audience, start_on, end_on, time_zone)
    values (family_id, guest_id, 'self', '2026-12-05', '2026-12-07', 'America/Chicago');
  delete from public.availability_blocks where group_id = family_id and user_id = guest_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Guest cannot remove their own availability'; end if;
  if not exists(select 1 from public.shared_dependent_rsvps(family_id, event_id) where response = 'maybe') then
    raise exception 'Family guest cannot read a submitted dependent RSVP';
  end if;
  if exists(select 1 from public.households where id = house_id)
    or exists(select 1 from public.dependents where id = child_id)
    or exists(select 1 from public.household_budget where household_id = house_id)
    or exists(select 1 from public.member_birthdays where user_id = owner_id and group_id = family_id)
    or exists(select 1 from public.dependent_rsvps where dependent_id = child_id)
    or exists(select 1 from public.shared_dependent_birthdays(family_id)) then
    raise exception 'Guest can read private household data';
  end if;
  begin
    insert into public.household_members (household_id, group_id, user_id, added_by)
      values (house_id, family_id, guest_id, owner_id);
    raise exception 'Guest granted themselves household access';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.household_members (household_id, group_id, user_id)
      values (house_id, family_id, owner_id);
    raise exception 'Guest can change permissions for a household they do not own';
  exception when foreign_key_violation then null;
  end;
  update public.dependent_rsvps set response = 'no' where dependent_id = child_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Guest can write another household RSVP'; end if;
  begin
    perform public.create_family_invite(family_id);
    raise exception 'Guest can issue an owner invitation';
  exception when raise_exception then
    if sqlerrm <> 'Not authorized' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  update public.dependents set share_birthday = true where id = child_id;
  update public.member_birthdays set share_birthday = true where user_id = owner_id and group_id = family_id;
  insert into public.household_members (household_id, group_id, user_id) values (house_id, family_id, guest_id);

  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  if not exists(select 1 from public.households where id = house_id)
    or not exists(select 1 from public.member_birthdays where user_id = owner_id and group_id = family_id)
    or not exists(select 1 from public.shared_dependent_birthdays(family_id) where birth_day = 29)
    or exists(select 1 from public.shared_dependent_rsvps(family_id, event_id)) then
    raise exception 'Household access or birthday sharing is incorrect';
  end if;
  update public.household_budget set monthly_cents = 35000 where household_id = house_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Co-manager cannot update the budget'; end if;
  update public.dependents set birth_day = 28 where id = child_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Co-manager cannot edit a dependent birthday'; end if;
  update public.dependent_rsvps set response = 'yes' where dependent_id = child_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Co-manager cannot RSVP for a dependent'; end if;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  delete from public.household_members where household_id = house_id and user_id = guest_id;

  perform set_config('request.jwt.claim.sub', guest_id::text, true);
  if exists(select 1 from public.household_budget where household_id = house_id)
    or exists(select 1 from public.dependents where id = child_id)
    or not exists(select 1 from public.shared_dependent_birthdays(family_id) where birth_day = 28) then
    raise exception 'Revocation affected the wrong household data';
  end if;

  perform set_config('request.jwt.claim.sub', outside_id::text, true);
  if exists(select 1 from public.shared_dependent_birthdays(family_id))
    or exists(select 1 from public.shared_dependent_rsvps(family_id, event_id)) then
    raise exception 'Outsider can read the family calendar or RSVP projection';
  end if;
  begin
    perform public.join_family_group(invite);
    raise exception 'An invitation could be reused';
  exception when raise_exception then
    if sqlerrm <> 'Invalid or expired invitation' then raise; end if;
  end;
end
$$;

reset role;
do $$
begin
  if has_table_privilege('anon', 'public.events', 'select')
    or has_table_privilege('anon', 'public.dependent_rsvps', 'select')
    or has_table_privilege('anon', 'public.household_budget', 'select')
    or has_function_privilege('anon', 'public.shared_dependent_birthdays(uuid)', 'execute')
    or has_table_privilege('anon', 'public.availability_blocks', 'select')
    or has_function_privilege('anon', 'public.family_roster(uuid)', 'execute')
    or has_function_privilege('anon', 'public.import_calendar_events(uuid,jsonb)', 'execute')
    or has_table_privilege('authenticated', 'private.family_invites', 'select')
    or has_function_privilege('anon', 'public.manage_family_group_link(uuid,text)', 'execute')
    or has_table_privilege('authenticated', 'private.family_group_links', 'select') then
    raise exception 'Unexpected anonymous or invitation storage access';
  end if;
end
$$;
set local role authenticated;
do $$
declare
  owner_id constant uuid := '14a861ce-495e-4aab-a496-0a5abb62f001';
  guest_one constant uuid := '14a861ce-495e-4aab-a496-0a5abb62f003';
  guest_two constant uuid := '14a861ce-495e-4aab-a496-0a5abb62f004';
  family_id uuid;
  link jsonb;
  first_token text;
  replacement text;
begin
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  family_id := public.create_family_group('Shared invite fixture');
  link := public.manage_family_group_link(family_id, 'create');
  first_token := link->>'token';
  if first_token is null or char_length(first_token) <> 64 or
    (link->>'expires_at')::timestamptz is distinct from now() + interval '7 days' then
    raise exception 'Group invite had an unexpected token or expiry';
  end if;
  link := public.manage_family_group_link(family_id, 'status');
  if link->>'token' is not null or link->>'expires_at' is null then
    raise exception 'Status should show expiry without returning the invitation secret';
  end if;
  begin
    perform public.manage_family_group_link(family_id, 'create');
    raise exception 'Create replaced an already active link';
  exception when raise_exception then
    if sqlerrm <> 'A group link is already active. Reopen Family to manage it.' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', guest_one::text, true);
  if public.join_family_group(first_token) <> family_id then raise exception 'First guest could not join'; end if;
  perform set_config('request.jwt.claim.sub', guest_two::text, true);
  if public.join_family_group(first_token) <> family_id then raise exception 'Second guest could not use the same link'; end if;
  if public.join_family_group(first_token) <> family_id then raise exception 'Repeating acceptance should be harmless'; end if;
  if (select count(*) from public.family_roster(family_id)) <> 3 then raise exception 'Expected exactly three members'; end if;
  begin
    perform public.manage_family_group_link(family_id, 'revoke');
    raise exception 'A guest could revoke an owner link';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  replacement := public.manage_family_group_link(family_id, 'replace')->>'token';
  begin
    perform public.join_family_group(first_token);
    raise exception 'A replaced group link still worked';
  exception when raise_exception then
    if sqlerrm <> 'Invalid or expired invitation' then raise; end if;
  end;
  perform public.manage_family_group_link(family_id, 'revoke');
  begin
    perform public.join_family_group(replacement);
    raise exception 'A revoked group link still worked';
  exception when raise_exception then
    if sqlerrm <> 'Invalid or expired invitation' then raise; end if;
  end;
  if (select count(*) from public.family_roster(family_id)) <> 3 then
    raise exception 'Revocation removed existing members';
  end if;
  replacement := public.manage_family_group_link(family_id, 'create')->>'token';
  perform set_config('test.shared_family_id', family_id::text, true);
  perform set_config('test.shared_token', replacement, true);
end
$$;

reset role;
update private.family_group_links set expires_at = now() - interval '1 second'
  where group_id = current_setting('test.shared_family_id')::uuid;
set local role authenticated;
do $$
begin
  begin
    perform public.join_family_group(current_setting('test.shared_token'));
    raise exception 'An expired group link still worked';
  exception when raise_exception then
    if sqlerrm <> 'Invalid or expired invitation' then raise; end if;
  end;
end
$$;
rollback;

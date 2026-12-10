begin;
insert into auth.users (id) values
  ('2f043ec9-2da8-479e-b37e-5220197e0011'),
  ('2f043ec9-2da8-479e-b37e-5220197e0012'),
  ('2f043ec9-2da8-479e-b37e-5220197e0013'),
  ('2f043ec9-2da8-479e-b37e-5220197e0014'),
  ('2f043ec9-2da8-479e-b37e-5220197e0015'),
  ('2f043ec9-2da8-479e-b37e-5220197e0016');
set local role authenticated;
do $$
declare
  host constant uuid := '2f043ec9-2da8-479e-b37e-5220197e0011';
  partner constant uuid := '2f043ec9-2da8-479e-b37e-5220197e0012';
  awaiting constant uuid := '2f043ec9-2da8-479e-b37e-5220197e0013';
  declined constant uuid := '2f043ec9-2da8-479e-b37e-5220197e0014';
  outsider constant uuid := '2f043ec9-2da8-479e-b37e-5220197e0015';
  second_partner constant uuid := '2f043ec9-2da8-479e-b37e-5220197e0016';
  family uuid;
  gathering uuid;
  home uuid;
  kid uuid;
  dish uuid;
  invite text;
  changed integer;
begin
  perform set_config('request.jwt.claim.sub', host::text, true);
  family := public.create_family_group('Event details test');
  invite := (public.manage_family_group_link(family, 'create'))->>'token';
  perform set_config('request.jwt.claim.sub', partner::text, true);
  perform public.join_family_group(invite);
  perform set_config('request.jwt.claim.sub', awaiting::text, true);
  perform public.join_family_group(invite);
  perform set_config('request.jwt.claim.sub', declined::text, true);
  perform public.join_family_group(invite);
  perform set_config('request.jwt.claim.sub', second_partner::text, true);
  perform public.join_family_group(invite);

  perform set_config('request.jwt.claim.sub', host::text, true);
  insert into public.events (group_id, creator_id, title, starts_at)
    values (family, host, 'Synthetic picnic', now() + interval '1 week') returning id into gathering;
  insert into public.households (group_id, manager_id, name) values (family, host, 'Synthetic household') returning id into home;
  insert into public.household_members (household_id, group_id, user_id)
    values (home, family, partner), (home, family, second_partner);
  if (select count(*) from public.household_rsvp_adults(family) where household_id = home) <> 3 then
    raise exception 'The owner cannot see the adults covered by their RSVP';
  end if;
  perform public.save_household_event_rsvp(gathering, home, 'yes');
  if (select count(*) from public.event_rsvps where event_id = gathering and response = 'yes') <> 3
    or exists (select 1 from public.event_rsvps where event_id = gathering and user_id in (declined, awaiting)) then
    raise exception 'The owner RSVP omitted a linked account or included an unrelated adult';
  end if;
  insert into public.dependents (household_id, group_id, display_name) values (home, family, 'Synthetic dependent') returning id into kid;

  perform set_config('request.jwt.claim.sub', partner::text, true);
  if (select count(*) from public.household_rsvp_adults(family) where household_id = home) <> 3 then
    raise exception 'A shared household member cannot see the adults covered by their RSVP';
  end if;
  perform public.save_household_event_location(home, '  Synthetic Porch  ');
  perform public.save_household_event_rsvp(gathering, home, 'yes');
  if (select count(*) from public.event_rsvps where event_id = gathering and response = 'yes') <> 3
    or not exists (select 1 from public.dependent_rsvps where dependent_id = kid and event_id = gathering and response = 'yes') then
    raise exception 'Household RSVP omitted a linked adult or dependent';
  end if;
  perform public.save_household_event_rsvp(gathering, home, 'no');
  if (select count(*) from public.event_rsvps where event_id = gathering and response = 'no') <> 3 then
    raise exception 'Co-manager could not change the household answer';
  end if;
  perform public.save_household_event_rsvp(gathering, home, 'yes');
  insert into public.event_contributions (event_id, group_id, household_id, item)
    values (gathering, family, home, 'Synthetic pie') returning id into dish;
  begin
    perform public.ping_event_rsvps(gathering);
    raise exception 'A non-organizer could send a ping';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', declined::text, true);
  perform public.save_household_event_rsvp(gathering, null, 'no');
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.save_household_event_rsvp(gathering, home, 'yes');
  if (select response from public.event_rsvps where event_id = gathering and user_id = declined) is distinct from 'no' then
    raise exception 'A household RSVP overwrote an unrelated adult response';
  end if;

  perform set_config('request.jwt.claim.sub', awaiting::text, true);
  if exists (select 1 from public.household_rsvp_adults(family)) then
    raise exception 'An unrelated relative can read the household RSVP roster';
  end if;
  insert into public.event_rsvps (event_id, group_id, user_id, response) values (gathering, family, awaiting, 'maybe');
  begin
    perform public.save_household_event_rsvp(gathering, home, 'no');
    raise exception 'A relative could RSVP for somebody else’s household';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_household_event_location(home, 'Unauthorized change');
    raise exception 'A relative could change another household’s location';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.households where id = home)
    or not exists (select 1 from public.family_event_locations(family) where location = 'Synthetic Porch')
    or not exists (select 1 from public.event_contributions_list(gathering)
      where item = 'Synthetic pie' and household_name = 'Synthetic household' and poster_id is null and not can_manage) then
    raise exception 'The family could not see the intended location and contribution or saw the private household';
  end if;
  delete from public.event_contributions where id = dish;
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'A relative removed another household’s item'; end if;

  perform set_config('request.jwt.claim.sub', host::text, true);
  if public.ping_event_rsvps(gathering) <> 1 or public.ping_event_rsvps(gathering) <> 0 then
    raise exception 'Ping targeted people who answered or spammed the pending recipient';
  end if;
  update public.event_contributions set item = 'Two synthetic pies' where id = dish;
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'A household owner could not manage a shared item'; end if;

  perform set_config('request.jwt.claim.sub', partner::text, true);
  if exists (select 1 from public.event_rsvp_reminder_alerts(family)) then raise exception 'Yes received a ping'; end if;
  perform set_config('request.jwt.claim.sub', declined::text, true);
  if exists (select 1 from public.event_rsvp_reminder_alerts(family)) then raise exception 'No received a ping'; end if;
  perform set_config('request.jwt.claim.sub', awaiting::text, true);
  if not exists (select 1 from public.event_rsvp_reminder_alerts(family) where event_id = gathering) then
    raise exception 'Maybe was treated as a final response';
  end if;
  perform public.save_household_event_rsvp(gathering, null, 'yes');
  if exists (select 1 from public.event_rsvp_reminder_alerts(family)) then raise exception 'Reminder stayed active after a reply'; end if;

  perform set_config('request.jwt.claim.sub', partner::text, true);
  perform public.save_household_event_location(home, '');
  if exists (select 1 from public.family_event_locations(family)) then raise exception 'Blank location is still listed'; end if;
  perform public.save_household_event_location(home, 'Synthetic Porch');

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  if exists (select 1 from public.family_event_locations(family))
    or exists (select 1 from public.event_contributions_list(gathering))
    or exists (select 1 from public.event_rsvp_reminder_alerts(family)) then
    raise exception 'Outsider can see family event data';
  end if;
end;
$$;
rollback;

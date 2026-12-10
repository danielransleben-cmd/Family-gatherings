begin;
insert into auth.users (id) values ('21006288-3df9-45cf-a5f0-4ba2c3bc0001'),
  ('21006288-3df9-45cf-a5f0-4ba2c3bc0002'), ('21006288-3df9-45cf-a5f0-4ba2c3bc0003');
insert into public.family_groups (id, owner_id, name)
  values ('21006288-3df9-45cf-a5f0-4ba2c3bc0010', '21006288-3df9-45cf-a5f0-4ba2c3bc0001', 'Notification fixture');
insert into public.family_members (group_id, user_id) select '21006288-3df9-45cf-a5f0-4ba2c3bc0010', id
  from auth.users where id in ('21006288-3df9-45cf-a5f0-4ba2c3bc0001','21006288-3df9-45cf-a5f0-4ba2c3bc0002','21006288-3df9-45cf-a5f0-4ba2c3bc0003');

set local role authenticated;
select set_config('request.jwt.claim.sub','21006288-3df9-45cf-a5f0-4ba2c3bc0002',true);
select public.set_device_event_push('https://fcm.googleapis.com/wp/fixture-2',
  jsonb_build_object('p256dh', repeat('A',87), 'auth',repeat('B',22)));
select set_config('request.jwt.claim.sub','21006288-3df9-45cf-a5f0-4ba2c3bc0003',true);
select public.set_device_event_push('https://fcm.googleapis.com/wp/fixture-3',
  jsonb_build_object('p256dh', repeat('C',87), 'auth',repeat('D',22)));
insert into public.notification_preferences (user_id, planning, rsvp_reminders)
  values ('21006288-3df9-45cf-a5f0-4ba2c3bc0003',false,false);
do $$
begin
  if has_function_privilege('authenticated','public.event_push_service(text,jsonb)','EXECUTE')
    or has_function_privilege('anon','public.set_device_event_push(text,jsonb)','EXECUTE') then
    raise exception 'Private push service is exposed';
  end if;
  begin
    perform public.set_device_event_push('https://fcm.googleapis.com/wp/fixture-2',
      jsonb_build_object('p256dh', repeat('C',87), 'auth',repeat('D',22)));
    raise exception 'Another account took over a device subscription';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','21006288-3df9-45cf-a5f0-4ba2c3bc0001',true);
insert into public.events (id, group_id, creator_id, title, starts_at, ends_at)
  values ('21006288-3df9-45cf-a5f0-4ba2c3bc0011','21006288-3df9-45cf-a5f0-4ba2c3bc0010','21006288-3df9-45cf-a5f0-4ba2c3bc0001',
  'New event', now() + interval '1 day', now() + interval '25 hours');
update public.events set title='Edited event', status='confirmed' where id='21006288-3df9-45cf-a5f0-4ba2c3bc0011';
select public.ping_event_rsvps('21006288-3df9-45cf-a5f0-4ba2c3bc0011');
select public.ping_event_rsvps('21006288-3df9-45cf-a5f0-4ba2c3bc0011');
reset role;
do $$
declare
  original_event constant uuid := '21006288-3df9-45cf-a5f0-4ba2c3bc0011';
  fixture_family constant uuid := '21006288-3df9-45cf-a5f0-4ba2c3bc0010';
  host constant uuid := '21006288-3df9-45cf-a5f0-4ba2c3bc0001';
  ended uuid;
  draft uuid;
  claim jsonb;
  token constant text := repeat('c',64);
begin
  if (select count(*) from private.device_push_deliveries where event_id=original_event and kind='new_event') <> 1
    or (select count(*) from private.device_push_deliveries where event_id=original_event and kind='rsvp_ping') <> 1
    or exists (select 1 from private.device_push_deliveries d join private.device_push_subscriptions s on s.id=d.subscription_id
      where d.event_id=original_event and s.user_id <> '21006288-3df9-45cf-a5f0-4ba2c3bc0002') then
    raise exception 'Creation, preference, or manual-only ping behavior failed';
  end if;

  insert into public.event_rsvps values (original_event,fixture_family,'21006288-3df9-45cf-a5f0-4ba2c3bc0002','yes');
  insert into private.device_push_dispatch (hash) values (sha256(convert_to(token,'UTF8')));
  claim := public.event_push_service('claim', jsonb_build_object('token',token));
  if not exists (select 1 from jsonb_array_elements(claim) item where item->>'event'=original_event::text
       and item->>'kind'='new_event' and item->>'deliver'='true')
    or not exists (select 1 from jsonb_array_elements(claim) item where item->>'event'=original_event::text
       and item->>'kind'='rsvp_ping' and item->>'deliver'='false')
    or public.event_push_service('claim', jsonb_build_object('token',token)) is not null then
    raise exception 'Claim replay or delivery eligibility was incorrect';
  end if;

  insert into public.events (group_id, creator_id, title, starts_at, ends_at)
    values (fixture_family,host,'Ended event',now()-interval '72 hours',now()-interval '71 hours') returning id into ended;
  insert into public.event_comments (event_id,group_id,user_id,body) values (ended,fixture_family,host,'Ended event comment');
  insert into public.events (group_id, creator_id, title)
    values (fixture_family,host,'Undated draft') returning id into draft;
  perform private.remove_finished_events();
  if exists (select 1 from public.events where id=ended)
    or exists (select 1 from public.event_comments where event_id=ended)
    or exists (select 1 from private.device_push_deliveries where event_id=ended)
    or (select count(*) from public.events where id in (original_event,draft)) <> 2 then
    raise exception 'Retention removed the wrong records or failed to cascade';
  end if;
end;
$$;
rollback;

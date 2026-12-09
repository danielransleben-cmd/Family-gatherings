begin;
insert into auth.users (id) values
  ('a89328a1-b8fa-40b1-bba5-040b36855201'),
  ('a89328a1-b8fa-40b1-bba5-040b36855202'),
  ('a89328a1-b8fa-40b1-bba5-040b36855203');
insert into public.family_groups (id, owner_id, name)
  values ('a89328a1-b8fa-40b1-bba5-040b36855210', 'a89328a1-b8fa-40b1-bba5-040b36855201', 'Calendar sync synthetic fixture');
insert into public.family_members (group_id,user_id) values
  ('a89328a1-b8fa-40b1-bba5-040b36855210', 'a89328a1-b8fa-40b1-bba5-040b36855201'),
  ('a89328a1-b8fa-40b1-bba5-040b36855210', 'a89328a1-b8fa-40b1-bba5-040b36855202');
set local role authenticated;
do $$
declare
  actor constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855201';
  relative constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855202';
  outsider constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855203';
  family constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855210';
  upload text;
begin
  perform set_config('request.jwt.claim.sub', actor::text, true);
  upload := public.connect_phone_calendar(family);
  perform set_config('test.calendar_token', upload, true);
  if public.calendar_sync_status(family)->>'provider' <> 'phone' then raise exception 'Missing phone connection'; end if;
  if has_function_privilege('authenticated', 'public.calendar_google_service(text,jsonb)', 'execute')
    or has_table_privilege('authenticated', 'private.calendar_sync_connections', 'select') then
    raise exception 'A signed-in user can read connection credentials';
  end if;
end;
$$;

reset role;
set local role anon;
select public.phone_calendar_snapshot(current_setting('test.calendar_token'),
  array[current_date + 1, current_date + 1, current_date + 2]);
do $$
begin
  if has_table_privilege('anon', 'public.calendar_busy_snapshots','select') then
    raise exception 'Anonymous users can read calendar availability';
  end if;
end;
$$;
reset role;

set local role authenticated;
do $$
declare
  actor constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855201';
  relative constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855202';
  outsider constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855203';
  family constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855210';
  value date[];
begin
  perform set_config('request.jwt.claim.sub', relative::text, true);
  select unavailable_days into value from public.calendar_busy_snapshots where group_id = family and user_id = actor;
  if value is distinct from array[current_date + 1, current_date + 2] then
    raise exception 'Shared days were not deduplicated';
  end if;
  if public.calendar_sync_status(family) is not null then raise exception 'Relative can read private sync status'; end if;
  perform public.disconnect_calendar_sync(family);
  if not exists (select 1 from public.calendar_busy_snapshots where group_id = family and user_id = actor) then
    raise exception 'Relative disconnected another calendar';
  end if;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  if exists (select 1 from public.calendar_busy_snapshots where group_id = family) then
    raise exception 'Outsider can see family availability';
  end if;
  begin
    perform public.connect_phone_calendar(family);
    raise exception 'Outsider created a connection';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform public.disconnect_calendar_sync(family);
  if exists (select 1 from public.calendar_busy_snapshots where group_id = family) then
    raise exception 'Calendar availability survived disconnection';
  end if;
  begin
    perform public.phone_calendar_snapshot(current_setting('test.calendar_token'), '{}'::date[]);
    raise exception 'Revoked phone token was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

select public.calendar_google_service('prepare', jsonb_build_object(
  'group_id', 'a89328a1-b8fa-40b1-bba5-040b36855210', 'user_id', 'a89328a1-b8fa-40b1-bba5-040b36855201',
  'state','test-one','verifier','fixture','calendar_zone','America/Chicago'));
do $$
begin
  if public.calendar_google_service('consume','{"state":"test-one"}') is null
    or public.calendar_google_service('consume','{"state":"test-one"}') is not null then
    raise exception 'OAuth state is missing or can be reused';
  end if;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a89328a1-b8fa-40b1-bba5-040b36855201', true);
select public.disconnect_calendar_sync('a89328a1-b8fa-40b1-bba5-040b36855210');
reset role;
do $$
begin
  begin
    perform public.calendar_google_service('activate','{"state":"test-one",
      "group_id":"a89328a1-b8fa-40b1-bba5-040b36855210","user_id":"a89328a1-b8fa-40b1-bba5-040b36855201"}');
    raise exception 'A cancelled connection activated after disconnect';
  exception when insufficient_privilege then null;
  end;
end;
$$;

do $$
declare
  family constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855210';
  actor constant uuid := 'a89328a1-b8fa-40b1-bba5-040b36855201';
  job_data jsonb := '{"token":"fixture-job"}';
  identity jsonb := jsonb_build_object('group_id', family, 'user_id', actor,
    'state', 'test-google', 'calendar_zone', 'America/Chicago');
  queue jsonb;
begin
  perform public.calendar_google_service('prepare', identity || '{"verifier":"fixture"}');
  perform public.calendar_google_service('consume', identity);
  perform public.calendar_google_service('activate', identity ||
    jsonb_build_object('credential', 'synthetic-ciphertext', 'days', array[current_date + 1]));
  update private.calendar_sync_connections set last_attempt = now() - interval '2 hours' where user_id = actor;
  insert into private.calendar_google_jobs(token_hash) values (sha256(convert_to('fixture-job', 'UTF8')));
  queue := public.calendar_google_service('claim', job_data);
  if jsonb_array_length(queue) <> 1 or queue->0->>'calendar_zone' <> 'America/Chicago'
    or public.calendar_google_service('claim', job_data) is not null then
    raise exception 'Google worker authorization or retry bounds failed';
  end if;
  perform public.calendar_google_service('write', jsonb_build_object('id', queue->0->>'id', 'days', array[current_date + 2]));
  if (select unavailable_days from public.calendar_busy_snapshots where group_id = family and user_id = actor)
    is distinct from array[current_date + 2] then raise exception 'Google refresh did not replace the dates'; end if;
end;
$$;
rollback;

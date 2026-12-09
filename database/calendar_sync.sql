-- Family members only see dates marked unavailable by a synced calendar.
create table public.calendar_busy_snapshots (
  group_id uuid not null,
  user_id uuid not null,
  unavailable_days date[] not null,
  synced_at timestamptz not null default now(),
  primary key (group_id, user_id),
  foreign key (group_id, user_id) references public.family_members(group_id, user_id) on delete cascade
);
alter table public.calendar_busy_snapshots enable row level security;
revoke all on public.calendar_busy_snapshots from public, anon, authenticated;
grant select on public.calendar_busy_snapshots to authenticated;
create policy calendar_busy_read on public.calendar_busy_snapshots for select to authenticated
  using (synced_at >= now() - interval '24 hours' and exists (
    select 1 from public.family_members m
    where m.group_id = calendar_busy_snapshots.group_id and m.user_id = (select auth.uid())
  ));

create table private.calendar_sync_connections (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  user_id uuid not null,
  provider text not null check (provider in ('phone', 'google')),
  phone_hash bytea unique,
  google_credential text,
  calendar_zone text not null default 'UTC',
  last_attempt timestamptz,
  last_error text,
  unique (group_id, user_id),
  foreign key (group_id, user_id) references public.family_members(group_id, user_id) on delete cascade,
  check ((provider = 'phone' and phone_hash is not null and google_credential is null) or
    (provider = 'google' and phone_hash is null and google_credential is not null))
);

create table private.calendar_google_oauth (
  state_hash bytea primary key,
  group_id uuid not null,
  user_id uuid not null,
  verifier text not null,
  calendar_zone text not null,
  claimed boolean not null default false,
  expires_at timestamptz not null default now() + interval '10 minutes',
  unique (group_id, user_id),
  foreign key (group_id, user_id) references public.family_members(group_id, user_id) on delete cascade
);

create table private.calendar_google_jobs (
  token_hash bytea primary key,
  expires_at timestamptz not null default now() + interval '5 minutes'
);
alter table private.calendar_sync_connections enable row level security;
alter table private.calendar_google_oauth enable row level security;
alter table private.calendar_google_jobs enable row level security;
revoke all on private.calendar_sync_connections, private.calendar_google_oauth, private.calendar_google_jobs from public, anon, authenticated;

create function private.save_calendar_days(p_group uuid, p_user uuid, p_days date[])
returns void language plpgsql set search_path = ''
as $$
declare
  current_day date := (now() at time zone 'UTC')::date;
  dates date[];
begin
  if p_days is null or cardinality(p_days) > 100 or exists (
    select 1 from unnest(p_days) day where day is null or day < current_day - 3 or day > current_day + 100
  ) then raise exception 'Invalid unavailable dates.' using errcode = '22023'; end if;

  select array(select distinct day from unnest(p_days) day order by day) into dates;
  insert into public.calendar_busy_snapshots (group_id, user_id, unavailable_days) values (p_group, p_user, dates)
  on conflict (group_id, user_id) do update set unavailable_days = excluded.unavailable_days, synced_at = now();
end;
$$;
revoke all on function private.save_calendar_days(uuid, uuid, date[]) from public, anon, authenticated;

create schema calendar_upload;
revoke all on schema calendar_upload from public, anon, authenticated;
grant usage on schema calendar_upload to anon, authenticated;

create function private.calendar_sync_status(p_group uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('provider', c.provider, 'synced_at', b.synced_at, 'last_error', c.last_error)
  from private.calendar_sync_connections c
  left join public.calendar_busy_snapshots b using (group_id, user_id)
  where c.group_id = p_group and c.user_id = (select auth.uid());
$$;

create function private.connect_phone_calendar(p_group uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  upload_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from public.family_members m where m.group_id = p_group and m.user_id = actor) then
    raise exception 'This family is unavailable.' using errcode = '42501';
  end if;
  delete from private.calendar_google_oauth where group_id = p_group and user_id = actor;
  insert into private.calendar_sync_connections (group_id, user_id, provider, phone_hash)
    values (p_group, actor, 'phone', sha256(convert_to(upload_token, 'UTF8')))
  on conflict (group_id, user_id) do update set id = gen_random_uuid(), provider = 'phone',
    phone_hash = excluded.phone_hash, google_credential = null, last_attempt = null, last_error = null;
  delete from public.calendar_busy_snapshots where group_id = p_group and user_id = actor;
  return upload_token;
end;
$$;

create function calendar_upload.phone_calendar_snapshot(p_token text, p_days date[])
returns void language plpgsql security definer set search_path = ''
as $$
declare connection private.calendar_sync_connections%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Reconnect this phone calendar.' using errcode = '42501';
  end if;
  select * into connection from private.calendar_sync_connections c
    where c.phone_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found then raise exception 'Reconnect this phone calendar.' using errcode = '42501'; end if;
  if connection.last_attempt > now() - interval '15 seconds' then return; end if;
  perform private.save_calendar_days(connection.group_id, connection.user_id, p_days);
  update private.calendar_sync_connections set last_attempt = now() where id = connection.id;
end;
$$;

create function private.disconnect_calendar_sync(p_group uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  delete from private.calendar_google_oauth where group_id = p_group and user_id = actor;
  delete from private.calendar_sync_connections where group_id = p_group and user_id = actor;
  delete from public.calendar_busy_snapshots where group_id = p_group and user_id = actor;
end;
$$;

create function public.calendar_sync_status(p_group uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.calendar_sync_status(p_group); $$;
create function public.connect_phone_calendar(p_group uuid)
returns text language sql security invoker set search_path = ''
as $$ select private.connect_phone_calendar(p_group); $$;
create function public.disconnect_calendar_sync(p_group uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.disconnect_calendar_sync(p_group); $$;
create function public.phone_calendar_snapshot(p_token text, p_days date[])
returns void language sql security invoker set search_path = ''
as $$ select calendar_upload.phone_calendar_snapshot(p_token, p_days); $$;
revoke all on function private.calendar_sync_status(uuid), public.calendar_sync_status(uuid),
  private.connect_phone_calendar(uuid), public.connect_phone_calendar(uuid),
  private.disconnect_calendar_sync(uuid), public.disconnect_calendar_sync(uuid),
  calendar_upload.phone_calendar_snapshot(text,date[]), public.phone_calendar_snapshot(text,date[])
  from public, anon, authenticated;
grant execute on function private.calendar_sync_status(uuid), public.calendar_sync_status(uuid),
  private.connect_phone_calendar(uuid), public.connect_phone_calendar(uuid),
  private.disconnect_calendar_sync(uuid), public.disconnect_calendar_sync(uuid) to authenticated;
grant execute on function calendar_upload.phone_calendar_snapshot(text,date[]),
  public.phone_calendar_snapshot(text,date[]) to anon, authenticated;

-- This interface is only called by the edge worker using its server credential.
create function public.calendar_google_service(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  family uuid := (p_data->>'group_id')::uuid;
  actor uuid := (p_data->>'user_id')::uuid;
  connection private.calendar_sync_connections%rowtype;
  result jsonb;
  days date[];
begin
  if p_action in ('activate', 'write') then
    select array(select jsonb_array_elements_text(p_data->'days')::date) into days;
  end if;
  if p_action = 'prepare' then
    if not exists (select 1 from public.family_members m where m.group_id = family and m.user_id = actor) then
      raise exception 'This family is unavailable.' using errcode = '42501';
    end if;
    delete from private.calendar_google_oauth where expires_at < now();
    insert into private.calendar_google_oauth (state_hash, group_id, user_id, verifier, calendar_zone)
      values (sha256(convert_to(p_data->>'state', 'UTF8')), family, actor, p_data->>'verifier', p_data->>'calendar_zone')
    on conflict (group_id, user_id) do update set state_hash = excluded.state_hash, verifier = excluded.verifier, expires_at = excluded.expires_at, calendar_zone = excluded.calendar_zone, claimed = false;
  elsif p_action = 'consume' then
    update private.calendar_google_oauth set claimed = true
      where state_hash = sha256(convert_to(p_data->>'state', 'UTF8')) and expires_at > now() and not claimed
      returning jsonb_build_object('group_id', group_id, 'user_id', user_id, 'verifier', verifier, 'calendar_zone', calendar_zone) into result;
  elsif p_action = 'activate' then
    delete from private.calendar_google_oauth where group_id = family and user_id = actor and claimed
      and state_hash = sha256(convert_to(p_data->>'state', 'UTF8')) and expires_at > now();
    if not found then raise exception 'Start the Google connection again.' using errcode = '42501'; end if;
    insert into private.calendar_sync_connections (group_id, user_id, provider, google_credential, last_attempt, calendar_zone)
      values (family, actor, 'google', p_data->>'credential', now(), p_data->>'calendar_zone')
    on conflict (group_id, user_id) do update set id = gen_random_uuid(), provider = 'google',
      google_credential = excluded.google_credential, calendar_zone = excluded.calendar_zone, phone_hash = null, last_error = null, last_attempt = now();
    perform private.save_calendar_days(family, actor, days);
  elsif p_action = 'claim' then
    delete from private.calendar_google_jobs where token_hash = sha256(convert_to(p_data->>'token', 'UTF8')) and expires_at > now();
    if not found then return null; end if;
    with pending as (
      select c.id from private.calendar_sync_connections c
      where c.provider = 'google' and c.last_error is distinct from 'reconnect'
        and (c.last_attempt is null or c.last_attempt <= now() - interval '1 hour')
      order by c.last_attempt nulls first limit 10 for update skip locked
    ), claimed as (
      update private.calendar_sync_connections c set last_attempt = now()
      from pending where c.id = pending.id returning c.id, c.google_credential, c.calendar_zone
    )
    select coalesce(jsonb_agg(to_jsonb(claimed)), '[]'::jsonb) into result from claimed;
  elsif p_action in ('write', 'error') then
    select * into connection from private.calendar_sync_connections c
      where c.id = (p_data->>'id')::uuid and c.provider = 'google' for update;
    if not found then return null; end if;
    if p_action = 'write' then
      perform private.save_calendar_days(connection.group_id, connection.user_id, days);
      update private.calendar_sync_connections set last_error = null where id = connection.id;
    else
      update private.calendar_sync_connections set last_error = case when p_data->>'code' = 'reconnect' then 'reconnect' else 'retry' end
        where id = connection.id;
      if p_data->>'code' = 'reconnect' then
        delete from public.calendar_busy_snapshots where group_id = connection.group_id and user_id = connection.user_id;
      end if;
    end if;
  else
    raise exception 'Unknown sync action.' using errcode = '22023';
  end if;
  return result;
end;
$$;
revoke all on function public.calendar_google_service(text,jsonb) from public, anon, authenticated;
grant execute on function public.calendar_google_service(text,jsonb) to service_role;

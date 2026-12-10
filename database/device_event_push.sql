create table private.device_push_key (
  singleton boolean primary key default true check (singleton),
  private_key text not null
);
insert into private.device_push_key (private_key)
values (encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'));

create table private.device_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  keys jsonb not null
);
create index device_push_subscriptions_user on private.device_push_subscriptions (user_id);

create table private.device_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references private.device_push_subscriptions(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  kind text not null check (kind in ('new_event', 'rsvp_ping')),
  queued_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  attempts integer not null default 0
);
create index device_push_deliveries_ready on private.device_push_deliveries (available_at);
create index device_push_deliveries_subscription on private.device_push_deliveries (subscription_id);
create index device_push_deliveries_event on private.device_push_deliveries (event_id);

create table private.device_push_dispatch (
  hash bytea primary key,
  expires_at timestamptz not null default now() + interval '2 minutes'
);
alter table private.device_push_key enable row level security;
alter table private.device_push_subscriptions enable row level security;
alter table private.device_push_deliveries enable row level security;
alter table private.device_push_dispatch enable row level security;
revoke all on private.device_push_key, private.device_push_subscriptions, private.device_push_deliveries,
  private.device_push_dispatch from public, anon, authenticated;

create function private.set_device_event_push(p_endpoint text, p_keys jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or p_endpoint is null or length(p_endpoint) > 2500
    or p_endpoint !~ '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]push[.]apple[.]com|[a-z0-9.-]+[.]notify[.]windows[.]com)/' then
    raise exception 'This browser is not set up for device notifications.' using errcode = '22023';
  end if;
  if p_keys is null then
    delete from private.device_push_subscriptions where endpoint = p_endpoint and user_id = actor;
    return;
  end if;
  if coalesce(p_keys->>'p256dh', '') !~ '^[A-Za-z0-9_-]{87}$'
    or coalesce(p_keys->>'auth', '') !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Invalid browser notification keys.' using errcode = '22023';
  end if;
  insert into private.device_push_subscriptions (user_id, endpoint, keys) values (
    actor, p_endpoint, jsonb_build_object('p256dh', p_keys->>'p256dh', 'auth', p_keys->>'auth'))
  on conflict (endpoint) do update set keys = excluded.keys where device_push_subscriptions.user_id = actor;
  if not found then
    raise exception 'Turn off notifications for the previous account on this device first.' using errcode = '42501';
  end if;
end;
$$;
create function public.set_device_event_push(p_endpoint text, p_keys jsonb)
returns void language sql security invoker set search_path = ''
as $$ select private.set_device_event_push(p_endpoint, p_keys); $$;

create function private.queue_created_event_push()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'cancelled' then return new; end if;
  insert into private.device_push_deliveries (subscription_id, event_id, kind)
  select s.id, new.id, 'new_event'
  from public.family_members m join private.device_push_subscriptions s on s.user_id = m.user_id
  left join public.notification_preferences p on p.user_id = m.user_id
  where m.group_id = new.group_id and m.user_id <> new.creator_id and coalesce(p.planning, true);
  return new;
end;
$$;
create trigger push_on_event_created after insert on public.events
for each row execute function private.queue_created_event_push();

create function private.queue_manual_rsvp_push()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.device_push_deliveries (subscription_id, event_id, kind)
  select s.id, new.event_id, 'rsvp_ping'
  from private.device_push_subscriptions s left join public.notification_preferences p on p.user_id = s.user_id
  where s.user_id = new.user_id and coalesce(p.rsvp_reminders, true);
  return new;
end;
$$;
create trigger push_on_manual_rsvp_ping after insert or update of reminded_at on public.event_rsvp_reminders
for each row execute function private.queue_manual_rsvp_push();

create function private.wake_device_push(p_url text)
returns void language plpgsql set search_path = ''
as $$
declare job_token text;
begin
  delete from private.device_push_dispatch where expires_at <= now();
  delete from private.device_push_deliveries where queued_at < now() - interval '1 hour';
  if not exists (select 1 from private.device_push_deliveries where available_at <= now() and attempts < 3) then return; end if;
  job_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into private.device_push_dispatch (hash) values (sha256(convert_to(job_token, 'UTF8')));
  perform net.http_post(url := p_url, headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object('token', job_token), timeout_milliseconds := 25000);
end;
$$;

create function private.event_push_service(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  result jsonb;
  delivery uuid;
  attempt integer;
begin
  if p_action = 'key' then
    return (select to_jsonb(k.private_key) from private.device_push_key k);
  elsif p_action = 'claim' then
    delete from private.device_push_dispatch where hash = sha256(convert_to(p_data->>'token', 'UTF8')) and expires_at > now();
    if not found then return null; end if;
    with ready as (
      select d.id from private.device_push_deliveries d
      where d.available_at <= now() and d.attempts < 3
      order by d.available_at, d.id limit 20 for update skip locked
    ), leased as (
      update private.device_push_deliveries d set attempts = attempts + 1, available_at = now() + interval '2 minutes'
      from ready r where d.id = r.id returning d.*
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'attempt', l.attempts, 'event', l.event_id, 'group', e.group_id, 'kind', l.kind,
      'subscription', jsonb_build_object('endpoint', s.endpoint, 'keys', s.keys),
      'deliver', m.user_id is not null and e.status <> 'cancelled' and case
        when l.kind = 'new_event' then coalesce(p.planning, true)
        else coalesce(p.rsvp_reminders, true) and not exists (
          select 1 from public.event_rsvps r where r.event_id = l.event_id and r.user_id = s.user_id and r.response in ('yes','no')
        ) end
    )), '[]'::jsonb) into result
    from leased l join private.device_push_subscriptions s on s.id = l.subscription_id
    join public.events e on e.id = l.event_id
    left join public.family_members m on m.group_id = e.group_id and m.user_id = s.user_id
    left join public.notification_preferences p on p.user_id = s.user_id;
    return result;
  elsif p_action = 'finish' then
    delivery := (p_data->>'id')::uuid;
    attempt := (p_data->>'attempt')::integer;
    if p_data->>'outcome' = 'expired' then
      delete from private.device_push_subscriptions s using private.device_push_deliveries d
      where d.id = delivery and d.attempts = attempt and d.subscription_id = s.id;
    elsif p_data->>'outcome' <> 'retry' or attempt >= 3 then
      delete from private.device_push_deliveries where id = delivery and attempts = attempt;
    end if;
  end if;
  return null;
end;
$$;
create function public.event_push_service(p_action text, p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.event_push_service(p_action, p_data); $$;

revoke all on function private.set_device_event_push(text,jsonb), public.set_device_event_push(text,jsonb),
  private.queue_created_event_push(), private.queue_manual_rsvp_push(), private.wake_device_push(text),
  private.event_push_service(text,jsonb), public.event_push_service(text,jsonb) from public, anon, authenticated;
grant execute on function private.set_device_event_push(text,jsonb), public.set_device_event_push(text,jsonb) to authenticated;
grant execute on function private.event_push_service(text,jsonb), public.event_push_service(text,jsonb) to service_role;

create table private.phone_calendar_handoffs (
  group_id uuid not null,
  user_id uuid not null,
  pair_hash bytea not null unique,
  expires_at timestamptz not null default now() + interval '10 minutes',
  primary key (group_id, user_id),
  foreign key (group_id, user_id) references public.family_members(group_id, user_id) on delete cascade
);
alter table private.phone_calendar_handoffs enable row level security;
revoke all on private.phone_calendar_handoffs from public, anon, authenticated;

create function private.prepare_phone_calendar_handoff(p_group uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  pair_code text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from public.family_members where group_id = p_group and user_id = actor) then
    raise exception 'This family is unavailable.' using errcode = '42501';
  end if;
  insert into private.phone_calendar_handoffs (group_id, user_id, pair_hash)
    values (p_group, actor, sha256(convert_to(pair_code, 'UTF8')))
  on conflict (group_id, user_id) do update set pair_hash = excluded.pair_hash, expires_at = excluded.expires_at;
  return pair_code;
end;
$$;

create function calendar_upload.finish_phone_calendar_handoff(p_pair text, p_token text, p_days date[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
  pending private.phone_calendar_handoffs%rowtype;
  upload_hash bytea;
begin
  if p_pair is null or p_pair !~ '^[0-9a-f]{64}$' or p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_token = p_pair then
    raise exception 'Restart phone sync from Family Gatherings.' using errcode = '42501';
  end if;
  upload_hash := sha256(convert_to(p_token, 'UTF8'));
  delete from private.phone_calendar_handoffs
    where pair_hash = sha256(convert_to(p_pair, 'UTF8')) and expires_at > now()
    returning * into pending;
  if not found then
    -- The phone may retry after losing the response to a successful upload.
    if exists (select 1 from private.calendar_sync_connections where phone_hash = upload_hash) then return; end if;
    raise exception 'Restart phone sync from Family Gatherings.' using errcode = '42501';
  end if;
  delete from private.calendar_google_oauth where group_id = pending.group_id and user_id = pending.user_id;
  insert into private.calendar_sync_connections (group_id, user_id, provider, phone_hash, last_attempt)
    values (pending.group_id, pending.user_id, 'phone', upload_hash, now())
  on conflict (group_id, user_id) do update set id = gen_random_uuid(), provider = 'phone',
    phone_hash = excluded.phone_hash, google_credential = null, last_attempt = now(), last_error = null;
  perform private.save_calendar_days(pending.group_id, pending.user_id, p_days);
end;
$$;

create function public.prepare_phone_calendar_handoff(p_group uuid)
returns text language sql security invoker set search_path = ''
as $$ select private.prepare_phone_calendar_handoff(p_group); $$;

create function public.finish_phone_calendar_handoff(p_pair text, p_token text, p_days date[])
returns void language sql security invoker set search_path = ''
as $$ select calendar_upload.finish_phone_calendar_handoff(p_pair, p_token, p_days); $$;

create or replace function private.disconnect_calendar_sync(p_group uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  delete from private.phone_calendar_handoffs where group_id = p_group and user_id = actor;
  delete from private.calendar_google_oauth where group_id = p_group and user_id = actor;
  delete from private.calendar_sync_connections where group_id = p_group and user_id = actor;
  delete from public.calendar_busy_snapshots where group_id = p_group and user_id = actor;
end;
$$;

revoke all on function private.prepare_phone_calendar_handoff(uuid), public.prepare_phone_calendar_handoff(uuid),
  calendar_upload.finish_phone_calendar_handoff(text,text,date[]), public.finish_phone_calendar_handoff(text,text,date[])
  from public, anon, authenticated;
grant execute on function private.prepare_phone_calendar_handoff(uuid), public.prepare_phone_calendar_handoff(uuid)
  to authenticated;
grant execute on function calendar_upload.finish_phone_calendar_handoff(text,text,date[]),
  public.finish_phone_calendar_handoff(text,text,date[]) to anon, authenticated;

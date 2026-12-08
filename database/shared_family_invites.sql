create table private.family_group_links (
  group_id uuid primary key references public.family_groups(id) on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null
);
alter table private.family_group_links enable row level security;
revoke all on private.family_group_links from public, anon, authenticated;

create function private.manage_family_group_link(p_group uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  token text;
  expiry timestamptz;
begin
  if caller is null or not exists (
    select 1 from public.family_groups where id = p_group and owner_id = caller
  ) then
    raise exception 'Only the family owner can manage group links.' using errcode = '42501';
  end if;

  case p_action
    when 'status' then
      select expires_at into expiry from private.family_group_links
      where group_id = p_group and expires_at > now();
    when 'revoke' then
      delete from private.family_group_links where group_id = p_group;
    when 'create', 'replace' then
      token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
      expiry := now() + interval '7 days';
      insert into private.family_group_links as link (group_id, token_hash, expires_at)
      values (p_group, sha256(convert_to(token, 'UTF8')), expiry)
      on conflict (group_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at
      where p_action = 'replace' or link.expires_at <= now();
      if not found then
        raise exception 'A group link is already active. Reopen Family to manage it.';
      end if;
    else
      raise exception 'Unknown group link action.' using errcode = '22023';
  end case;
  return jsonb_build_object('token', token, 'expires_at', expiry);
end
$$;

create function public.manage_family_group_link(p_group uuid, p_action text)
returns jsonb
language sql volatile security invoker set search_path = ''
as $$ select private.manage_family_group_link(p_group, p_action) $$;
revoke all on function private.manage_family_group_link(uuid, text), public.manage_family_group_link(uuid, text)
  from public, anon, authenticated;
grant execute on function private.manage_family_group_link(uuid, text), public.manage_family_group_link(uuid, text)
  to authenticated;

create or replace function private.join_family_group(p_token text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  gid uuid;
  uid uuid := (select auth.uid());
  hashed_token bytea;
begin
  if uid is null then raise exception 'Sign in required'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Invalid or expired invitation'; end if;
  hashed_token := sha256(convert_to(p_token, 'UTF8'));

  delete from private.family_invites
  where token_hash = hashed_token and expires_at > now()
  returning group_id into gid;
  if gid is null then
    -- Hold a shared lock so taking down or replacing the link cannot race an enrollment.
    select group_id into gid from private.family_group_links
    where token_hash = hashed_token and expires_at > now()
    for share;
  end if;
  if gid is null then raise exception 'Invalid or expired invitation'; end if;

  insert into public.family_members (group_id, user_id) values (gid, uid) on conflict do nothing;
  return gid;
end
$$;
revoke all on function private.join_family_group(text) from public, anon, authenticated;
grant execute on function private.join_family_group(text) to authenticated;

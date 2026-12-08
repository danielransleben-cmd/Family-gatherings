create schema if not exists private;
revoke all on schema private from public,anon,authenticated;
create table private.family_invites (
 token_hash bytea primary key,
 group_id uuid not null references public.family_groups(id) on delete cascade,
 expires_at timestamptz not null
);
alter table private.family_invites enable row level security;
create function public.create_family_group(p_name text) returns uuid language plpgsql security definer set search_path='' as $$
declare gid uuid; uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'Sign in required'; end if;
 insert into public.family_groups(owner_id,name) values(uid,trim(p_name)) returning id into gid;
 insert into public.family_members(group_id,user_id) values(gid,uid);
 return gid;
end $$;
create function public.create_family_invite(p_group uuid) returns text language plpgsql security definer set search_path='' as $$
declare token text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
 if auth.uid() is null or not exists(select 1 from public.family_groups where id=p_group and owner_id=auth.uid()) then raise exception 'Not authorized'; end if;
 delete from private.family_invites where group_id=p_group and expires_at<=now();
 insert into private.family_invites(token_hash,group_id,expires_at) values(sha256(convert_to(token,'UTF8')),p_group,now()+interval '7 days');
 return token;
end $$;
create function public.join_family_group(p_token text) returns uuid language plpgsql security definer set search_path='' as $$
declare gid uuid; uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'Sign in required'; end if;
 if p_token is null or length(p_token)<>64 then raise exception 'Invalid or expired invitation'; end if;
 delete from private.family_invites where token_hash=sha256(convert_to(p_token,'UTF8')) and expires_at>now() returning group_id into gid;
 if gid is null then raise exception 'Invalid or expired invitation'; end if;
 insert into public.family_members(group_id,user_id) values(gid,uid) on conflict do nothing;
 return gid;
end $$;
revoke all on function public.create_family_group(text),public.create_family_invite(uuid),public.join_family_group(text) from public,anon,authenticated;
grant execute on function public.create_family_group(text),public.create_family_invite(uuid),public.join_family_group(text) to authenticated;

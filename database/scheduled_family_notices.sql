create table public.scheduled_family_notices (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.family_groups (id) on delete cascade,
  notice_key text not null,
  title text not null check (char_length(title) between 1 and 150),
  summary text not null check (char_length(summary) between 1 and 750),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  unique (group_id, notice_key)
);

alter table public.scheduled_family_notices enable row level security;
revoke all on public.scheduled_family_notices from public, anon, authenticated;
grant select on public.scheduled_family_notices to authenticated;
create policy active_family_notice on public.scheduled_family_notices for select to authenticated
  using (
    starts_at <= now() and ends_at > now() and exists (
      select 1 from public.family_members m
      where m.group_id = scheduled_family_notices.group_id and m.user_id = (select auth.uid())
    )
  );

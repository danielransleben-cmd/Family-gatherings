create table public.availability_blocks (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  user_id uuid not null,
  audience text not null check (audience in ('self', 'kids')),
  start_on date not null,
  end_on date,
  time_zone text not null check (
    char_length(time_zone) between 1 and 80
    and pg_catalog.timezone(time_zone, timestamptz '2000-01-01 00:00:00+00') is not null
  ),
  weekend_start smallint,
  weekends smallint[] not null default '{}',
  foreign key (group_id, user_id) references public.family_members (group_id, user_id) on delete cascade,
  check (end_on is null or end_on >= start_on),
  check (
    (weekend_start is null and cardinality(weekends) = 0 and end_on is not null)
    or (weekend_start is not null and weekend_start in (5, 6)
      and cardinality(weekends) between 1 and 5
      and weekends <@ array[1, 2, 3, 4, 5]::smallint[]
      and array_position(weekends, null) is null)
  )
);

create index availability_blocks_member_idx on public.availability_blocks (group_id, user_id);
alter table public.availability_blocks enable row level security;
revoke all on public.availability_blocks from public, anon, authenticated;
grant select, insert, delete on public.availability_blocks to authenticated;

create policy availability_blocks_family_read on public.availability_blocks for select to authenticated
  using (exists (
    select 1 from public.family_members member
    where member.group_id = availability_blocks.group_id and member.user_id = (select auth.uid())
  ));

create policy availability_blocks_own_insert on public.availability_blocks for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.family_members member
      where member.group_id = availability_blocks.group_id and member.user_id = (select auth.uid())
    )
  );

create policy availability_blocks_own_delete on public.availability_blocks for delete to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.family_members member
      where member.group_id = availability_blocks.group_id and member.user_id = (select auth.uid())
    )
  );

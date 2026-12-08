grant update (audience, start_on, end_on, weekend_start, weekends)
on public.availability_blocks to authenticated;

create policy availability_blocks_own_update on public.availability_blocks for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.family_members member
      where member.group_id = availability_blocks.group_id and member.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.family_members member
      where member.group_id = availability_blocks.group_id and member.user_id = (select auth.uid())
    )
  );

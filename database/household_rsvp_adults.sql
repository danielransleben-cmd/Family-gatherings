-- List the adults a member can reply for in each of their households.
create function private.household_rsvp_adults(p_group uuid)
returns table (household_id uuid, user_id uuid)
language sql stable security definer set search_path = ''
as $$
  with accessible as (
    select h.id, h.manager_id
    from public.households h
    join public.family_members actor on actor.group_id = h.group_id and actor.user_id = (select auth.uid())
    where h.group_id = p_group and (h.manager_id = actor.user_id or exists (
      select 1 from public.household_members m
      where m.household_id = h.id and m.user_id = actor.user_id
    ))
  )
  select h.id, h.manager_id from accessible h
  union all
  select h.id, m.user_id from accessible h join public.household_members m on m.household_id = h.id;
$$;

create function public.household_rsvp_adults(p_group uuid)
returns table (household_id uuid, user_id uuid)
language sql stable security invoker set search_path = ''
as $$ select * from private.household_rsvp_adults(p_group); $$;

revoke all on function private.household_rsvp_adults(uuid), public.household_rsvp_adults(uuid) from public, anon, authenticated;
grant execute on function private.household_rsvp_adults(uuid), public.household_rsvp_adults(uuid) to authenticated;

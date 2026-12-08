-- Preserve birthdays that an adult explicitly shared under the original UI.
alter table public.member_birthdays add column share_birthday boolean not null default true;
alter table public.member_birthdays alter column share_birthday set default false;
alter table public.dependents add column share_birthday boolean not null default false;
grant update (all_day) on public.events to authenticated;
grant update (share_birthday) on public.member_birthdays, public.dependents to authenticated;

drop policy birthday_read on public.member_birthdays;
create policy birthday_read on public.member_birthdays for select to authenticated
  using (user_id = (select auth.uid()) or (share_birthday and exists (
    select 1 from public.family_members m
    where m.group_id = member_birthdays.group_id and m.user_id = (select auth.uid())
  )));

alter table public.households add unique (id, group_id, manager_id);

create table public.household_members (
  household_id uuid not null,
  group_id uuid not null,
  user_id uuid not null,
  added_by uuid not null default auth.uid(),
  primary key (household_id, user_id),
  foreign key (household_id, group_id, added_by) references public.households (id, group_id, manager_id) on delete cascade,
  foreign key (group_id, user_id) references public.family_members (group_id, user_id) on delete cascade,
  check (user_id <> added_by)
);
create index household_members_user_idx on public.household_members (user_id, group_id);
alter table public.household_members enable row level security;
revoke all on public.household_members from public, anon, authenticated;
grant select, insert, delete on public.household_members to authenticated;

create policy household_member_read on public.household_members for select to authenticated
  using (user_id = (select auth.uid()) or added_by = (select auth.uid()));
create policy household_member_add on public.household_members for insert to authenticated
  with check (added_by = (select auth.uid()));
create policy household_member_remove on public.household_members for delete to authenticated
  using (user_id = (select auth.uid()) or added_by = (select auth.uid()));

drop policy household_read on public.households;
create policy household_read on public.households for select to authenticated
  using (manager_id = (select auth.uid()) or exists (
    select 1 from public.household_members m
    where m.household_id = households.id and m.user_id = (select auth.uid())
  ));

-- The household SELECT policy is the shared access check for its private records.
drop policy dependent_manage on public.dependents;
create policy dependent_manage on public.dependents for all to authenticated
  using (exists (select 1 from public.households h where h.id = dependents.household_id))
  with check (exists (select 1 from public.households h where h.id = dependents.household_id));

create table public.household_budget (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 100),
  kind text not null check (kind in ('income', 'expense')),
  monthly_cents integer not null check (monthly_cents between 1 and 100000000)
);
create index household_budget_household_idx on public.household_budget (household_id);
alter table public.household_budget enable row level security;
revoke all on public.household_budget from public, anon, authenticated;
grant select, insert, delete on public.household_budget to authenticated;
grant update (label, kind, monthly_cents) on public.household_budget to authenticated;
create policy household_budget_access on public.household_budget for all to authenticated
  using (exists (select 1 from public.households h where h.id = household_budget.household_id))
  with check (exists (select 1 from public.households h where h.id = household_budget.household_id));

drop policy dependent_rsvp_read on public.dependent_rsvps;
drop policy dependent_rsvp_manage on public.dependent_rsvps;
create policy dependent_rsvp_read on public.dependent_rsvps for select to authenticated
  using (exists (select 1 from public.dependents d where d.id = dependent_rsvps.dependent_id));
create policy dependent_rsvp_manage on public.dependent_rsvps for all to authenticated
  using (exists (select 1 from public.dependents d where d.id = dependent_rsvps.dependent_id))
  with check (
    exists (select 1 from public.dependents d where d.id = dependent_rsvps.dependent_id)
    and exists (select 1 from public.events e where e.id = dependent_rsvps.event_id and e.status <> 'cancelled')
  );

-- Keep the wider calendar and event RSVP projections separate from household records.
create schema if not exists private;
grant usage on schema private to authenticated;

create function private.shared_dependent_birthdays(p_group uuid)
returns table (display_name text, birth_month integer, birth_day integer)
language sql stable security definer set search_path = ''
as $$
  select d.display_name, d.birth_month, d.birth_day
  from public.dependents d
  where d.group_id = p_group and d.share_birthday and d.birth_month is not null
    and exists (
      select 1 from public.family_members m where m.group_id = p_group and m.user_id = (select auth.uid())
    );
$$;

create function public.shared_dependent_birthdays(p_group uuid)
returns table (display_name text, birth_month integer, birth_day integer)
language sql stable security invoker set search_path = ''
as $$ select * from private.shared_dependent_birthdays(p_group); $$;

create function private.shared_dependent_rsvps(p_group uuid, p_event uuid)
returns table (display_name text, response text)
language sql stable security definer set search_path = ''
as $$
  select d.display_name, r.response
  from public.dependent_rsvps r
  join public.dependents d on d.id = r.dependent_id and d.group_id = r.group_id
  where r.group_id = p_group and r.event_id = p_event
    and exists (
      select 1 from public.family_members m where m.group_id = p_group and m.user_id = (select auth.uid())
    )
    and not exists (
      select 1 from public.households h
      where h.id = d.household_id and (h.manager_id = (select auth.uid()) or exists (
        select 1 from public.household_members a
        where a.household_id = h.id and a.user_id = (select auth.uid())
      ))
    );
$$;

create function public.shared_dependent_rsvps(p_group uuid, p_event uuid)
returns table (display_name text, response text)
language sql stable security invoker set search_path = ''
as $$ select * from private.shared_dependent_rsvps(p_group, p_event); $$;

revoke all on function private.shared_dependent_birthdays(uuid), public.shared_dependent_birthdays(uuid),
  private.shared_dependent_rsvps(uuid, uuid), public.shared_dependent_rsvps(uuid, uuid) from public, anon, authenticated;
grant execute on function private.shared_dependent_birthdays(uuid), public.shared_dependent_birthdays(uuid),
  private.shared_dependent_rsvps(uuid, uuid), public.shared_dependent_rsvps(uuid, uuid) to authenticated;

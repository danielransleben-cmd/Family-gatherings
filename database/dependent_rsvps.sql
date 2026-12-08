alter table public.dependents add unique (id, group_id);

create table public.dependent_rsvps (
  event_id uuid not null,
  group_id uuid not null,
  dependent_id uuid not null,
  response text not null check (response in ('yes', 'no', 'maybe')),
  primary key (event_id, dependent_id),
  foreign key (event_id, group_id) references public.events(id, group_id) on delete cascade,
  foreign key (dependent_id, group_id) references public.dependents(id, group_id) on delete cascade
);

create index dependent_rsvps_dependent_idx on public.dependent_rsvps (dependent_id, group_id);
alter table public.dependent_rsvps enable row level security;
revoke all on public.dependent_rsvps from public, anon, authenticated;
grant select, insert, delete on public.dependent_rsvps to authenticated;
grant update (response) on public.dependent_rsvps to authenticated;

create policy dependent_rsvp_read on public.dependent_rsvps for select to authenticated
  using (exists (select 1 from public.events e where e.id = dependent_rsvps.event_id));

create policy dependent_rsvp_manage on public.dependent_rsvps for all to authenticated
  using (
    exists (
      select 1 from public.dependents d
      join public.households h on h.id = d.household_id and h.group_id = d.group_id
      where d.id = dependent_rsvps.dependent_id and d.group_id = dependent_rsvps.group_id
        and h.manager_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.dependents d
      join public.households h on h.id = d.household_id and h.group_id = d.group_id
      where d.id = dependent_rsvps.dependent_id and d.group_id = dependent_rsvps.group_id
        and h.manager_id = (select auth.uid())
    )
    and exists (select 1 from public.events e where e.id = dependent_rsvps.event_id and e.status <> 'cancelled')
  );

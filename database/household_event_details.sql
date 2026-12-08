-- One Yes/No reply covers the selected private household in a single transaction.
create function private.save_household_event_rsvp(p_event uuid, p_household uuid, p_response text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  family uuid;
  household_owner uuid;
begin
  if actor is null or p_response is null or p_response not in ('yes', 'no') then
    raise exception 'Choose Yes or No.' using errcode = '22023';
  end if;
  select e.group_id into family
  from public.events e
  join public.family_members m on m.group_id = e.group_id and m.user_id = actor
  where e.id = p_event and e.status <> 'cancelled'
  for update of e;
  if not found then raise exception 'You cannot RSVP to this event.' using errcode = '42501'; end if;

  if p_household is not null then
    select h.manager_id into household_owner from public.households h
    where h.id = p_household and h.group_id = family and (h.manager_id = actor or exists (
      select 1 from public.household_members m where m.household_id = h.id and m.user_id = actor
    ));
    if not found then raise exception 'This household is unavailable.' using errcode = '42501'; end if;
  end if;

  insert into public.event_rsvps (event_id, group_id, user_id, response)
    select p_event, family, adults.user_id, p_response
    from (select actor as user_id union select household_owner where household_owner is not null
          union select m.user_id from public.household_members m where m.household_id = p_household) adults
    order by adults.user_id
  on conflict (event_id, user_id) do update set response = excluded.response;

  insert into public.dependent_rsvps (event_id, group_id, dependent_id, response)
    select p_event, family, d.id, p_response from public.dependents d
    where d.household_id = p_household and d.group_id = family order by d.id
  on conflict (event_id, dependent_id) do update set response = excluded.response;
end;
$$;

create function public.save_household_event_rsvp(p_event uuid, p_household uuid, p_response text)
returns void language sql security invoker set search_path = ''
as $$ select private.save_household_event_rsvp(p_event, p_household, p_response); $$;

alter table public.notification_preferences add column rsvp_reminders boolean not null default true;
grant update (rsvp_reminders) on public.notification_preferences to authenticated;

create table public.event_rsvp_reminders (
  event_id uuid not null,
  group_id uuid not null,
  user_id uuid not null,
  reminded_at timestamptz not null default now(),
  primary key (event_id, user_id),
  foreign key (event_id, group_id) references public.events (id, group_id) on delete cascade,
  foreign key (group_id, user_id) references public.family_members (group_id, user_id) on delete cascade
);
create index event_rsvp_reminders_recipient_idx on public.event_rsvp_reminders (user_id, group_id, reminded_at desc);
alter table public.event_rsvp_reminders enable row level security;
revoke all on public.event_rsvp_reminders from public, anon, authenticated;
grant select on public.event_rsvp_reminders to authenticated;
create policy event_rsvp_reminder_recipient on public.event_rsvp_reminders for select to authenticated
  using (user_id = (select auth.uid()));

create function private.ping_event_rsvps(p_event uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  family uuid;
  sent integer;
begin
  select e.group_id into family from public.events e
  where e.id = p_event and e.creator_id = actor and e.status <> 'cancelled'
    and (e.starts_at is null or case
      when e.all_day and e.ends_at is not null then e.ends_at > date_trunc('day', now(), 'UTC')
      when e.all_day then e.starts_at >= date_trunc('day', now(), 'UTC')
      else coalesce(e.ends_at, e.starts_at) >= now() end)
  for update of e;
  if not found then raise exception 'Only the organizer can ping for an active event.' using errcode = '42501'; end if;

  insert into public.event_rsvp_reminders (event_id, group_id, user_id)
    select p_event, family, m.user_id from public.family_members m
    where m.group_id = family and m.user_id <> actor and not exists (
      select 1 from public.event_rsvps r
      where r.event_id = p_event and r.user_id = m.user_id and r.response in ('yes', 'no')
    )
  on conflict (event_id, user_id) do update set reminded_at = excluded.reminded_at
    where public.event_rsvp_reminders.reminded_at <= now() - interval '1 hour';
  get diagnostics sent = row_count;
  return sent;
end;
$$;

create function public.ping_event_rsvps(p_event uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.ping_event_rsvps(p_event); $$;

create function public.event_rsvp_reminder_alerts(p_group uuid)
returns table (id text, kind text, event_id uuid, title text, summary text, happened_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select 'rsvp:' || n.event_id || ':' || extract(epoch from n.reminded_at), 'rsvp_reminders',
    e.id, e.title, 'The organizer is waiting for your RSVP', n.reminded_at
  from public.event_rsvp_reminders n
  join public.events e on e.id = n.event_id and e.group_id = n.group_id
  where n.group_id = p_group and n.user_id = (select auth.uid()) and e.status <> 'cancelled'
    and n.reminded_at >= now() - interval '14 days'
    and (e.starts_at is null or coalesce(e.ends_at, e.starts_at) >= now() - interval '1 day')
    and not exists (
      select 1 from public.event_rsvps r
      where r.event_id = n.event_id and r.user_id = n.user_id and r.response in ('yes', 'no')
    )
  order by n.reminded_at desc limit 100;
$$;

create table public.event_contributions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  group_id uuid not null,
  household_id uuid,
  created_by uuid not null default auth.uid(),
  item text not null check (char_length(trim(item)) between 1 and 750),
  created_at timestamptz not null default now(),
  foreign key (event_id, group_id) references public.events (id, group_id) on delete cascade,
  foreign key (household_id, group_id) references public.households (id, group_id) on delete cascade,
  foreign key (group_id, created_by) references public.family_members (group_id, user_id) on delete cascade
);
create index event_contributions_event_idx on public.event_contributions (event_id, created_at);
create index event_contributions_household_idx on public.event_contributions (household_id, group_id);
alter table public.event_contributions enable row level security;
revoke all on public.event_contributions from public, anon, authenticated;
grant select, delete on public.event_contributions to authenticated;
grant insert (event_id, group_id, household_id, item), update (item) on public.event_contributions to authenticated;

create policy contribution_access on public.event_contributions for all to authenticated
  using (
    (household_id is null and created_by = (select auth.uid()))
    or exists (select 1 from public.households h where h.id = event_contributions.household_id)
  )
  with check (
    ((household_id is null and created_by = (select auth.uid()))
      or exists (select 1 from public.households h where h.id = event_contributions.household_id))
    and exists (select 1 from public.events e
      where e.id = event_contributions.event_id and e.group_id = event_contributions.group_id and e.status <> 'cancelled')
  );

-- Keep previously posted pledges visible under the original contributor's name.
insert into public.event_contributions (event_id, group_id, created_by, item)
select i.event_id, i.group_id, s.user_id, s.quantity || ' × ' || i.label ||
  case when s.note = '' then '' else ' · ' || s.note end
from public.item_signups s join public.event_items i on i.id = s.item_id and i.group_id = s.group_id;

-- Expose the name a household chose to post under without exposing its private record.
create function private.event_contributions_list(p_event uuid)
returns table (id uuid, item text, household_name text, poster_id uuid, can_manage boolean)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.item, h.name, case when c.household_id is null then c.created_by end,
    case when c.household_id is null then c.created_by = (select auth.uid()) else
      h.manager_id = (select auth.uid()) or exists (
        select 1 from public.household_members hm where hm.household_id = h.id and hm.user_id = (select auth.uid())
      )
    end
  from public.event_contributions c left join public.households h on h.id = c.household_id and h.group_id = c.group_id
  where c.event_id = p_event and exists (
    select 1 from public.family_members m where m.group_id = c.group_id and m.user_id = (select auth.uid())
  )
  order by c.created_at, c.id;
$$;

create function public.event_contributions_list(p_event uuid)
returns table (id uuid, item text, household_name text, poster_id uuid, can_manage boolean)
language sql stable security invoker set search_path = ''
as $$ select * from private.event_contributions_list(p_event); $$;

revoke all on function private.save_household_event_rsvp(uuid, uuid, text), public.save_household_event_rsvp(uuid, uuid, text),
  private.ping_event_rsvps(uuid), public.ping_event_rsvps(uuid), public.event_rsvp_reminder_alerts(uuid),
  private.event_contributions_list(uuid), public.event_contributions_list(uuid) from public, anon, authenticated;
grant execute on function private.save_household_event_rsvp(uuid, uuid, text), public.save_household_event_rsvp(uuid, uuid, text),
  private.ping_event_rsvps(uuid), public.ping_event_rsvps(uuid), public.event_rsvp_reminder_alerts(uuid),
  private.event_contributions_list(uuid), public.event_contributions_list(uuid) to authenticated;

alter table public.households add column event_location text not null default ''
  check (char_length(event_location) <= 300);
create function private.save_household_event_location(p_household uuid, p_location text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  update public.households h set event_location = btrim(p_location)
    where h.id = p_household and (h.manager_id = actor or exists (
      select 1 from public.household_members m where m.household_id = h.id and m.user_id = actor
    ));
  if not found then raise exception 'This household is unavailable.' using errcode = '42501'; end if;
end;
$$;

create function public.save_household_event_location(p_household uuid, p_location text)
returns void language sql security invoker set search_path = ''
as $$ select private.save_household_event_location(p_household, p_location); $$;

revoke all on function private.save_household_event_location(uuid, text), public.save_household_event_location(uuid, text)
  from public, anon, authenticated;
grant execute on function private.save_household_event_location(uuid, text), public.save_household_event_location(uuid, text)
  to authenticated;

create function private.family_event_locations(p_group uuid)
returns table (location text)
language sql stable security definer set search_path = ''
as $$
  select distinct btrim(h.event_location)
  from public.households h
  where h.group_id = p_group and btrim(h.event_location) <> '' and exists (
    select 1 from public.family_members m where m.group_id = p_group and m.user_id = (select auth.uid())
  )
  order by 1;
$$;

create function public.family_event_locations(p_group uuid)
returns table (location text)
language sql stable security invoker set search_path = ''
as $$ select * from private.family_event_locations(p_group); $$;

revoke all on function private.family_event_locations(uuid), public.family_event_locations(uuid) from public, anon, authenticated;
grant execute on function private.family_event_locations(uuid), public.family_event_locations(uuid) to authenticated;

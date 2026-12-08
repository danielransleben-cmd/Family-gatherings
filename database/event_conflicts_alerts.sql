create table public.event_conflicts (
  event_id uuid not null,
  group_id uuid not null,
  user_id uuid not null default auth.uid(),
  note text not null default '' check (char_length(note) <= 300),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id),
  foreign key (event_id, group_id) references public.events (id, group_id) on delete cascade,
  foreign key (group_id, user_id) references public.family_members (group_id, user_id) on delete cascade
);
create index event_conflicts_group_idx on public.event_conflicts (group_id, updated_at desc);
alter table public.event_conflicts enable row level security;
revoke all on public.event_conflicts from public, anon, authenticated;
grant select, delete on public.event_conflicts to authenticated;
grant insert (event_id, group_id, user_id, note), update (note) on public.event_conflicts to authenticated;

create policy event_conflict_read on public.event_conflicts for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_conflicts.event_id));
create policy event_conflict_insert on public.event_conflicts for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.events e where e.id = event_conflicts.event_id and e.status <> 'cancelled'
  ));
create policy event_conflict_update on public.event_conflicts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.events e where e.id = event_conflicts.event_id and e.status <> 'cancelled'
  ));
create policy event_conflict_delete on public.event_conflicts for delete to authenticated
  using (user_id = (select auth.uid()));

create table public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  conflicts boolean not null default true,
  planning boolean not null default true,
  birthdays boolean not null default true
);
alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from public, anon, authenticated;
grant select, insert on public.notification_preferences to authenticated;
grant update (conflicts, planning, birthdays) on public.notification_preferences to authenticated;
create policy own_notification_preferences on public.notification_preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Avoid retimestamping older events and proposals when enabling the feed.
alter table public.events add column planning_updated_at timestamptz;
alter table public.events alter column planning_updated_at set default now();
alter table public.event_proposals add column proposed_at timestamptz;
alter table public.event_proposals alter column proposed_at set default now();
create index events_planning_activity_idx on public.events (group_id, planning_updated_at desc)
  where planning_updated_at is not null;
create index event_proposals_activity_idx on public.event_proposals (group_id, proposed_at desc)
  where proposed_at is not null;

create function private.stamp_event_conflict() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.note is distinct from old.note then new.updated_at := clock_timestamp(); end if;
  return new;
end;
$$;
create trigger stamp_event_conflict before update of note on public.event_conflicts
  for each row execute function private.stamp_event_conflict();

create function private.stamp_event_planning() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.status, new.starts_at, new.ends_at, new.all_day)
    is distinct from (old.status, old.starts_at, old.ends_at, old.all_day) then
    new.planning_updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
create trigger stamp_event_planning before update of status, starts_at, ends_at, all_day on public.events
  for each row execute function private.stamp_event_planning();
revoke all on function private.stamp_event_conflict(), private.stamp_event_planning() from public, anon, authenticated;

create function public.event_alerts(p_group uuid, p_conflicts boolean, p_planning boolean)
returns table (id text, kind text, event_id uuid, title text, summary text, happened_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  with upcoming as (
    select e.* from public.events e
    where e.group_id = p_group and e.status <> 'cancelled'
      and (e.starts_at is null or coalesce(e.ends_at, e.starts_at) >= now() - interval '1 day')
  ),
  alerts as (
    select 'conflict:' || c.event_id || ':' || c.user_id || ':' || extract(epoch from c.updated_at),
      'conflicts', e.id, e.title, 'A family member reported a conflict', c.updated_at
    from upcoming e join public.event_conflicts c on c.event_id = e.id and c.group_id = e.group_id
    where p_conflicts and c.user_id <> (select auth.uid())
    union all
    select 'event:' || e.id || ':' || extract(epoch from e.planning_updated_at),
      'planning', e.id, e.title,
      case when e.status = 'confirmed' then 'Event confirmed or rescheduled' else 'Event planning updated' end,
      e.planning_updated_at
    from upcoming e
    where p_planning and e.creator_id <> (select auth.uid()) and e.planning_updated_at >= now() - interval '14 days'
    union all
    select 'proposal:' || p.id, 'planning', e.id, e.title, 'A time was proposed', p.proposed_at
    from upcoming e join public.event_proposals p on p.event_id = e.id and p.group_id = e.group_id
    where p_planning and e.status = 'planning' and e.creator_id <> (select auth.uid()) and p.proposed_at >= now() - interval '14 days'
  )
  select * from alerts order by 6 desc limit 100;
$$;
revoke all on function public.event_alerts(uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.event_alerts(uuid, boolean, boolean) to authenticated;

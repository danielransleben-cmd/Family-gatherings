create table public.events (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null references public.family_groups(id) on delete cascade,
 creator_id uuid not null,
 title text not null check(char_length(title) between 1 and 150),
 description text not null default '',
 location text not null default '',
 starts_at timestamptz,
 ends_at timestamptz,
 status text not null default 'planning' check(status in ('planning','confirmed','cancelled')),
 unique(id,group_id),
 foreign key(group_id,creator_id) references public.family_members(group_id,user_id),
 check(ends_at is null or (starts_at is not null and ends_at>starts_at)),
 check(status<>'confirmed' or starts_at is not null)
);
create table public.event_proposals (
 id uuid primary key default gen_random_uuid(),
 event_id uuid not null,group_id uuid not null,
 starts_at timestamptz not null,ends_at timestamptz not null check(ends_at>starts_at),
 foreign key(event_id,group_id) references public.events(id,group_id) on delete cascade
);
create table public.event_rsvps (
 event_id uuid not null,group_id uuid not null,user_id uuid not null,
 response text not null check(response in ('yes','no','maybe')),
 primary key(event_id,user_id),
 foreign key(event_id,group_id) references public.events(id,group_id) on delete cascade,
 foreign key(group_id,user_id) references public.family_members(group_id,user_id) on delete cascade
);
alter table public.events enable row level security;
alter table public.event_proposals enable row level security;
alter table public.event_rsvps enable row level security;
revoke all on public.events,public.event_proposals,public.event_rsvps from anon,authenticated;
grant select,insert,delete on public.events to authenticated;
grant update(title,description,location,starts_at,ends_at,status) on public.events to authenticated;
grant select,insert,delete on public.event_proposals to authenticated;
grant select,insert,delete on public.event_rsvps to authenticated;
grant update(response) on public.event_rsvps to authenticated;
create policy event_read on public.events for select to authenticated using(exists(select 1 from public.family_members m where m.group_id=events.group_id and m.user_id=(select auth.uid())));
create policy event_manage on public.events for all to authenticated using(creator_id=(select auth.uid()) and exists(select 1 from public.family_members m where m.group_id=events.group_id and m.user_id=(select auth.uid()))) with check(creator_id=(select auth.uid()) and exists(select 1 from public.family_members m where m.group_id=events.group_id and m.user_id=(select auth.uid())));
create policy proposal_read on public.event_proposals for select to authenticated using(exists(select 1 from public.events e where e.id=event_proposals.event_id));
create policy proposal_manage on public.event_proposals for all to authenticated using(exists(select 1 from public.events e where e.id=event_proposals.event_id and e.creator_id=(select auth.uid()))) with check(exists(select 1 from public.events e where e.id=event_proposals.event_id and e.creator_id=(select auth.uid())));
create policy rsvp_read on public.event_rsvps for select to authenticated using(exists(select 1 from public.events e where e.id=event_rsvps.event_id));
create policy rsvp_manage on public.event_rsvps for all to authenticated using(user_id=(select auth.uid()) and exists(select 1 from public.events e where e.id=event_rsvps.event_id)) with check(user_id=(select auth.uid()) and exists(select 1 from public.events e where e.id=event_rsvps.event_id));
create index events_group_idx on public.events(group_id);
create index proposals_event_idx on public.event_proposals(event_id);

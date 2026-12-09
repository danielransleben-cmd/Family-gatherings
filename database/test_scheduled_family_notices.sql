begin;
insert into auth.users (id) values
  ('10236a55-3bcc-499e-8489-21547497e001'),
  ('10236a55-3bcc-499e-8489-21547497e002');
insert into public.family_groups (id, owner_id, name)
  values ('10236a55-3bcc-499e-8489-21547497e100', '10236a55-3bcc-499e-8489-21547497e001', 'Scheduled reminder test');
insert into public.family_members (group_id, user_id)
  values ('10236a55-3bcc-499e-8489-21547497e100', '10236a55-3bcc-499e-8489-21547497e001');
insert into public.scheduled_family_notices (group_id, notice_key, title, summary, starts_at, ends_at)
select '10236a55-3bcc-499e-8489-21547497e100', key, 'Synthetic reminder', 'Synthetic instructions', starts_at, ends_at
from (values
  ('active', now() - interval '1 hour', now() + interval '1 hour'),
  ('future', now() + interval '1 hour', now() + interval '2 hours'),
  ('expired', now() - interval '2 hours', now() - interval '1 hour')
) notice(key, starts_at, ends_at);

set local role authenticated;
do $$
declare
  family constant uuid := '10236a55-3bcc-499e-8489-21547497e100';
  household uuid;
begin
  perform set_config('request.jwt.claim.sub', '10236a55-3bcc-499e-8489-21547497e001', true);
  if (select array_agg(notice_key) from public.scheduled_family_notices where group_id = family)
    is distinct from array['active'] then raise exception 'Only active notices should be visible'; end if;
  if has_table_privilege('authenticated', 'public.scheduled_family_notices', 'insert')
    or has_table_privilege('authenticated', 'public.scheduled_family_notices', 'update')
    or has_table_privilege('anon', 'public.scheduled_family_notices', 'select') then
    raise exception 'Unexpected notice permissions';
  end if;

  insert into public.households (group_id, manager_id, name, event_location)
    values (family, auth.uid(), 'Synthetic home', 'Synthetic picnic spot') returning id into household;
  if not exists (select 1 from public.family_event_locations(family) where location = 'Synthetic picnic spot') then
    raise exception 'The new household location is missing from the dropdown';
  end if;

  perform set_config('request.jwt.claim.sub', '10236a55-3bcc-499e-8489-21547497e002', true);
  if exists (select 1 from public.scheduled_family_notices where group_id = family)
    or exists (select 1 from public.family_event_locations(family)) then
    raise exception 'Outsider can access private family data';
  end if;
end;
$$;
rollback;

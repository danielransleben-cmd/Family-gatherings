alter table public.events
  add column calendar_import_key text check (calendar_import_key ~ '^[0-9a-f]{64}$'),
  add column all_day boolean not null default false,
  add constraint events_calendar_import_key_unique unique (group_id, calendar_import_key),
  add constraint events_all_day_dates check (
    not all_day or (
      starts_at is not null
      and (starts_at at time zone 'UTC')::time = time '00:00'
      and (ends_at is null or (ends_at at time zone 'UTC')::time = time '00:00')
    )
  );

create function public.import_calendar_events(p_group uuid, p_events jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  added integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to import calendar events.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'Provide an array of calendar events.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) not between 1 and 60 then
    raise exception 'Import 1 to 60 events per batch.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_events) as item(calendar_import_key text)
    where item.calendar_import_key is null
  ) then
    raise exception 'Every imported event needs a calendar key.' using errcode = '22023';
  end if;

  insert into public.events (
    group_id, creator_id, title, description, location, starts_at, ends_at, status, calendar_import_key, all_day
  )
  select p_group, (select auth.uid()), btrim(item.title), coalesce(item.description, ''),
    coalesce(item.location, ''), item.starts_at, item.ends_at, 'confirmed', item.calendar_import_key, coalesce(item.all_day, false)
  from jsonb_to_recordset(p_events) as item(
    title text, description text, location text, starts_at timestamptz, ends_at timestamptz, calendar_import_key text, all_day boolean
  )
  on conflict (group_id, calendar_import_key) do nothing;

  get diagnostics added = row_count;
  return added;
end
$$;

revoke all on function public.import_calendar_events(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.import_calendar_events(uuid, jsonb) to authenticated;

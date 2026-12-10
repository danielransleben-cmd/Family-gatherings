-- Family Gatherings retention uses Central Time for events with no exact end time.
create function private.remove_finished_events()
returns integer
language plpgsql set search_path = ''
as $$
declare removed integer;
begin
  delete from public.events e
  where e.starts_at is not null and
    case
      when e.all_day then
        ((coalesce((e.ends_at at time zone 'UTC')::date,
                    (e.starts_at at time zone 'UTC')::date + 1))::timestamp at time zone 'America/Chicago')
      when e.ends_at is not null then e.ends_at
      else (((e.starts_at at time zone 'America/Chicago')::date + 1)::timestamp at time zone 'America/Chicago')
    end <= now();
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function private.remove_finished_events() from public, anon, authenticated;

select cron.schedule('family-gatherings-remove-finished-events', '15 * * * *',
  'select private.remove_finished_events()');

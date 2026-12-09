create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create function private.queue_google_calendar_refresh(p_url text)
returns void language plpgsql set search_path = ''
as $$
declare
  job_token text;
begin
  delete from private.calendar_google_jobs where expires_at <= now();
  if not exists (select 1 from private.calendar_sync_connections c where c.provider = 'google'
    and c.last_error is distinct from 'reconnect'
    and (c.last_attempt is null or c.last_attempt <= now() - interval '1 hour')) then return; end if;
  job_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into private.calendar_google_jobs (token_hash) values (sha256(convert_to(job_token, 'UTF8')));
  perform net.http_post(url := p_url, headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object('token', job_token), timeout_milliseconds := 60000);
end;
$$;
revoke all on function private.queue_google_calendar_refresh(text) from public, anon, authenticated;

-- The server-only wrapper delegates to the private delivery functions.
alter function public.event_push_service(text,jsonb) security definer;

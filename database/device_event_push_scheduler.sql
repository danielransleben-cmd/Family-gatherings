select cron.schedule('family-gatherings-event-push', '* * * * *',
  $$select private.wake_device_push('https://gxwyupwszbtbcgaagypf.supabase.co/functions/v1/event-push')$$);

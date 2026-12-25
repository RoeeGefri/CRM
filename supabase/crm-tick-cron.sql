-- Digital Frame: wakes the CRM every minute (time-based automations, waits, wait-for-reply timeouts).
-- On Vercel nothing runs between requests, so Supabase calls POST /admin/crm/api/worker/tick.
-- Run once in the Supabase SQL editor, after the site has the CRM function and CRM_CRON_SECRET is set on Vercel.
-- Replace the two placeholders. The secret is kept in Supabase Vault, not in the job's text.
-- Touches no table of the business system.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('<same value as CRM_CRON_SECRET on Vercel>', 'crm_cron_secret');

select cron.unschedule(jobid) from cron.job where jobname = 'crm-tick';
select cron.schedule('crm-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://<site domain>/admin/crm/api/worker/tick',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'crm_cron_secret'),
      'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000)
$$);

-- Check: select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'crm-tick') order by start_time desc limit 5;
--        select status_code, content from net._http_response order by created desc limit 5;

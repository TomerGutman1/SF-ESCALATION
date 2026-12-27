-- Wake the agent service when there is work. The call carries no data and no secret: the service then asks
-- the queue itself, with its own token. A lost call is repeated every minute while a job is ready.
create extension if not exists pg_net;
create extension if not exists pg_cron;

create function public.wake_service() returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  address text := (select service_url from public.job_settings);
begin
  if address is not null and exists (select 1 from public.ready_jobs()) then
    perform net.http_post(url := address || '/wake', body := '{}'::jsonb, timeout_milliseconds := 5000);
  end if;
end $$;

create function public.wake_after_change() returns trigger
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform public.wake_service();
  return null;
exception when others then
  return null; -- A failed call must never undo a decision or an event. The minute check tries again.
end $$;

revoke all on function public.wake_service, public.wake_after_change from public, anon, authenticated;

create trigger wake_on_event after insert on public.jobs for each statement execute function public.wake_after_change();
create trigger wake_on_decision after update of status on public.actions for each row
  when (old.status = 'proposed' and new.status <> 'proposed') execute function public.wake_after_change();
select cron.schedule('wake-the-agent', '* * * * *', 'select public.wake_service()');

-- The queue between Salesforce, the person who decides, and the agent service.
-- One job is one escalation. It lives until the approved actions are written.
-- Nothing here can approve an action: a job only says that there is work to look at.

create table public.jobs (
  id bigint generated always as identity primary key,
  event_id text not null unique,
  case_number text not null check (case_number ~ '^\d{8}$'),
  -- Also the id in public.runs and of the saved state, so a restart finds its run again.
  run_id uuid not null unique default gen_random_uuid(),
  status text not null default 'queued' check (status in ('queued', 'running', 'waiting', 'done', 'skipped', 'failed')),
  attempts int not null default 0,
  not_before timestamptz not null default now(),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  claimed_at timestamptz,
  finished_at timestamptz,
  error text
);
-- A case has one open job at most. A second escalation while the first is open starts nothing.
create unique index one_open_job_per_case on public.jobs (case_number) where status in ('queued', 'running', 'waiting');

create table public.job_settings (
  only_row boolean primary key default true check (only_row),
  runs_per_day int not null default 20,
  service_url text
);
insert into public.job_settings default values;

alter table public.jobs enable row level security;
alter table public.job_settings enable row level security;
revoke all on public.jobs, public.job_settings from anon, authenticated;
grant select on public.jobs to authenticated;
create policy "approvers read jobs" on public.jobs for select to authenticated using ((select public.is_approver()));

-- Called by the edge function after it has checked the signature. Returns false for an event that starts nothing.
create function public.enqueue_job(p_event text, p_case_number text) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
begin
  insert into public.jobs (event_id, case_number) values (p_event, p_case_number) on conflict do nothing;
  return found;
end $$;

-- Jobs that can go on now: new ones up to the daily limit, ones whose actions are all decided, and ones left by a crash.
create function public.ready_jobs() returns setof public.jobs
language sql stable security definer set search_path = ''
as $$
  select * from public.jobs j
  where (j.status = 'queued' and j.not_before <= now() and (
      j.started_at is not null
      or (select count(*) from public.jobs s where s.started_at >= date_trunc('day', now()))
         < (select runs_per_day from public.job_settings)))
    or (j.status = 'waiting' and not exists (
      select 1 from public.actions a where a.run_id = j.run_id and a.status = 'proposed'))
    or (j.status = 'running' and j.claimed_at < now() - interval '5 minutes')
  order by j.id
$$;

create function public.claim_job() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  job public.jobs;
begin
  perform public.require_server_token();
  -- One claim at a time, so that two services cannot take the same job or pass the daily limit together.
  perform pg_advisory_xact_lock(hashtext('claim_job'));
  -- A job that stopped the service five times must not run, and cost money, for ever.
  update public.jobs set status = 'failed', finished_at = now(), error = 'The service stopped during this job five times.'
  where status = 'running' and claimed_at < now() - interval '5 minutes' and attempts >= 5;
  select * into job from public.ready_jobs() limit 1;
  if job.id is null then
    return null;
  end if;
  update public.jobs set status = 'running', claimed_at = now(), started_at = coalesce(started_at, now()),
    attempts = attempts + 1
  where id = job.id returning * into job;
  return jsonb_build_object('id', job.id, 'run_id', job.run_id, 'case_number', job.case_number, 'attempts', job.attempts);
end $$;

-- What the service did with the job. `retry` puts it back in the queue, or gives up after five attempts in a row.
create function public.finish_job(p_job bigint, p_status text, p_error text default null) returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  result text;
begin
  perform public.require_server_token();
  if p_status not in ('waiting', 'done', 'skipped', 'retry') then
    raise exception 'Unknown status %', p_status;
  end if;
  update public.jobs set
    status = case when p_status <> 'retry' then p_status when attempts < 5 then 'queued' else 'failed' end,
    not_before = now() + attempts * interval '30 seconds',
    attempts = case when p_status = 'waiting' then 0 else attempts end,
    finished_at = case when p_status in ('done', 'skipped') or (p_status = 'retry' and attempts >= 5) then now() end,
    error = left(p_error, 1000)
  where id = p_job and status = 'running'
  returning status into result;
  return result;
end $$;

revoke all on function public.enqueue_job, public.ready_jobs, public.claim_job, public.finish_job from public, anon, authenticated;
grant execute on function public.enqueue_job to service_role;
grant execute on function public.claim_job, public.finish_job to anon;

-- The saved state of paused runs. The service signs in with this role, which can reach nothing else.
-- Its password is set outside the repository.
create role desk_agent nologin noinherit;
grant desk_agent to current_user;
create schema checkpoints authorization desk_agent;
alter role desk_agent set search_path = checkpoints;

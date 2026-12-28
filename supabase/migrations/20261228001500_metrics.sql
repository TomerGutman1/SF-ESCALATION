-- One row for each run that an escalated case started. The metrics page computes every number from these rows.

-- Why a run was only a test, such as 'Failure drill'. Empty for a run in normal use.
alter table public.jobs add column test_note text;

-- security_invoker: the rules of the tables decide what a person sees, so only approvers get rows.
create view public.job_metrics with (security_invoker = true) as
select j.id, j.case_number, j.status, j.test_note, j.created_at as escalated_at, r.created_at as brief_at,
  extract(epoch from r.created_at - j.created_at)::float as seconds_to_brief,
  -- Empty, not zero, for a run without a recorded model call.
  (select sum(s.cost_usd)::float from public.spans s where s.job_id = j.id) as cost_usd,
  a.waiting, a.approved_as_is, a.edited, a.rejected
from public.jobs j
left join public.runs r on r.id = j.run_id
cross join lateral (
  select count(*) filter (where status = 'proposed')::int as waiting,
    count(*) filter (where status in ('approved', 'applying', 'applied') and approved_value = trim(proposed_value))::int as approved_as_is,
    count(*) filter (where status in ('approved', 'applying', 'applied') and approved_value <> trim(proposed_value))::int as edited,
    count(*) filter (where status = 'rejected')::int as rejected
  from public.actions where run_id = j.run_id
) a
where j.status <> 'skipped';

revoke all on public.job_metrics from anon, authenticated;
grant select on public.job_metrics to authenticated;

-- Checks the rows behind the metrics inside a transaction that is rolled back. Any failure raises an error.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'approver@test.example'), ('00000000-0000-0000-0000-00000000000b', 'visitor@test.example');
insert into public.approvers values ('00000000-0000-0000-0000-00000000000a');
insert into public.jobs (event_id, case_number, run_id, status, created_at) values
  ('m1', '99999991', '00000000-0000-0000-0000-0000000000f1', 'done', '2026-12-27T10:00:00Z'),
  ('m2', '99999992', '00000000-0000-0000-0000-0000000000f2', 'failed', '2026-12-27T10:00:00Z'),
  ('m3', '99999993', '00000000-0000-0000-0000-0000000000f3', 'skipped', '2026-12-27T10:00:00Z');
insert into public.runs (id, case_number, brief, created_at) values
  ('00000000-0000-0000-0000-0000000000f1', '99999991', '{}', '2026-12-27T10:00:30Z');
insert into public.actions (run_id, place, type, proposed_value, reason, status, approved_value, decided_by, decided_at)
select '00000000-0000-0000-0000-0000000000f1', place, 'create_task', 'Call ', 'r', status, value,
  '00000000-0000-0000-0000-00000000000a', now()
from (values (1, 'applied', 'Call'), (2, 'approved', 'Call today'), (3, 'rejected', null), (4, 'proposed', null)) as v (place, status, value);
insert into public.spans (span_id, job_id, name, started_at, ms, cost_usd)
select s.id, j.id, 'chat', now(), 1, s.cost from public.jobs j, (values ('00000000000000b1', 0.001), ('00000000000000b2', 0.002)) as s (id, cost)
where j.event_id = 'm1';

set local role authenticated;
do $$
declare
  m public.job_metrics;
begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000b"}', true);
  assert (select count(*) from public.job_metrics) = 0, 'a visitor sees nothing';
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000a"}', true);
  select * into m from public.job_metrics where case_number = '99999991';
  assert m.seconds_to_brief = 30, 'the time runs from the event to the brief';
  assert m.cost_usd = 0.003, 'the cost is the sum of the model calls';
  assert (m.approved_as_is, m.edited, m.rejected, m.waiting) = (1, 1, 1, 1), 'each decision counts once, and a space at the end is no edit';
  select * into m from public.job_metrics where case_number = '99999992';
  assert m.id is not null and m.cost_usd is null and m.seconds_to_brief is null, 'what was not measured stays empty';
  assert not exists (select 1 from public.job_metrics where case_number = '99999993'), 'a case that was not escalated does not count';
end $$;

rollback;

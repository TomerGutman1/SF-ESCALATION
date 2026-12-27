-- Checks the queue inside a transaction that is rolled back. Any failure raises an error.
begin;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'approver@test.example');
insert into public.approvers values ('00000000-0000-0000-0000-00000000000a');
insert into public.server_tokens values (encode(sha256('test-token'), 'hex'));
delete from public.jobs;
update public.job_settings set runs_per_day = 2, service_url = null;

create function pg_temp.refused(command text) returns boolean language plpgsql as $$
begin
  execute command;
  return false;
exception when others then
  return true;
end $$;

set local role anon;
do $$
begin
  assert pg_temp.refused('select public.enqueue_job(''e'', ''00000001'')'), 'the public key cannot add a job';
  assert pg_temp.refused('select public.claim_job()'), 'no token must be refused';
  assert pg_temp.refused('select * from public.jobs'), 'the public key cannot read jobs';
end $$;

set local role service_role;
do $$
begin
  assert public.enqueue_job('e1', '00000001'), 'a new event starts a job';
  assert not public.enqueue_job('e1', '00000001'), 'the same event twice starts nothing';
  assert not public.enqueue_job('e2', '00000001'), 'a case with an open job gets no second one';
  assert public.enqueue_job('e3', '00000002');
  assert public.enqueue_job('e4', '00000003');
end $$;

set local role anon;
do $$
declare
  one jsonb;
  two jsonb;
  made jsonb;
begin
  perform set_config('request.headers', '{"x-desk-token": "test-token"}', true);
  one := public.claim_job();
  assert one ->> 'case_number' = '00000001', 'the oldest job comes first';
  two := public.claim_job();
  assert two ->> 'case_number' = '00000002', 'a claimed job is not given out again';
  assert public.claim_job() is null, 'the daily limit holds the third job back';

  made := public.propose_actions((one ->> 'run_id')::uuid, '00000001', '{"actions": [{"type": "create_task", "value": "Call", "reason": "r"}]}');
  assert public.finish_job((one ->> 'id')::bigint, 'waiting') = 'waiting';
  assert public.claim_job() is null, 'a job waits while an action is undecided';
  assert public.finish_job((two ->> 'id')::bigint, 'retry', 'boom') = 'queued', 'a failed job goes back';
  assert public.claim_job() is null, 'and waits a little before the next try';
  assert public.finish_job((two ->> 'id')::bigint, 'done') is null, 'only a running job can be finished';
  assert pg_temp.refused('select public.finish_job(1, ''approved'')'), 'an unknown status is refused';
  perform set_config('test.action', made -> 0 ->> 'id', true);
end $$;

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000a"}', true);
  assert (select count(*) from public.jobs) = 3, 'an approver sees the jobs';
  perform public.decide_action(current_setting('test.action')::uuid, true);
end $$;

reset role;
update public.jobs set not_before = now() where case_number = '00000002';
set local role anon;
do $$
declare
  job jsonb;
begin
  job := public.claim_job();
  assert job ->> 'case_number' = '00000001' and job ->> 'attempts' = '1', 'the job goes on after the decision';
  assert public.finish_job((job ->> 'id')::bigint, 'done') = 'done';
  assert public.claim_job() ->> 'attempts' = '2', 'a retry does not count against the daily limit';
end $$;

reset role;
update public.jobs set claimed_at = now() - interval '6 minutes', attempts = 4 where case_number = '00000002';
set local role anon;
do $$
declare
  job jsonb := public.claim_job();
begin
  assert job ->> 'case_number' = '00000002', 'a job left by a crash is taken again';
  assert public.finish_job((job ->> 'id')::bigint, 'retry', 'boom') = 'failed', 'five attempts are enough';
end $$;

reset role;
update public.jobs set status = 'running', claimed_at = now() - interval '6 minutes' where case_number = '00000002';
set local role anon;
do $$
begin
  assert public.claim_job() is null, 'a job that keeps stopping the service is given up';
end $$;
reset role;
do $$
begin
  assert (select status from public.jobs where case_number = '00000002') = 'failed';
end $$;

set local role service_role;
do $$
begin
  assert public.enqueue_job('e5', '00000001'), 'a finished case can be escalated again';
end $$;

rollback;

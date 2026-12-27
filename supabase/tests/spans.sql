-- Checks the trace inside a transaction that is rolled back. Any failure raises an error.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'approver@test.example'), ('00000000-0000-0000-0000-00000000000b', 'visitor@test.example');
insert into public.approvers values ('00000000-0000-0000-0000-00000000000a');
insert into public.server_tokens values (encode(sha256('test-token'), 'hex'));
insert into public.jobs (event_id, case_number) values ('trace-test', '99999999');
do $$
begin
  perform set_config('test.job', id::text, true) from public.jobs where event_id = 'trace-test';
end $$;

create function pg_temp.refused(command text) returns boolean language plpgsql as $$
begin
  execute command;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.record() returns void language sql as $$
  select public.record_spans(current_setting('test.job')::bigint, '[
    {"span_id": "00000000000000a1", "name": "execute_tool search", "started_at": "2026-12-27T10:00:00Z", "ms": 12, "error": "timeout"},
    {"span_id": "00000000000000a2", "parent_span_id": "00000000000000a1", "name": "chat m", "started_at": "2026-12-27T10:00:01Z",
     "ms": 900, "cost_usd": 0.0012, "attributes": {"gen_ai.request.model": "m"}}]')
$$;

set local role anon;
do $$
begin
  assert pg_temp.refused('select pg_temp.record()'), 'no token must be refused';
  assert pg_temp.refused('select * from public.spans'), 'the public key cannot read the trace';
  perform set_config('request.headers', '{"x-desk-token": "test-token"}', true);
  perform pg_temp.record();
  perform pg_temp.record(); -- a repeated call stores nothing twice
end $$;

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000b"}', true);
  assert (select count(*) from public.spans) = 0, 'a visitor sees nothing';
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000a"}', true);
  assert (select count(*) from public.spans where job_id = current_setting('test.job')::bigint) = 2, 'an approver reads the trace';
  assert (select error from public.spans where span_id = '00000000000000a1') = 'timeout', 'the error is kept';
  assert pg_temp.refused('delete from public.spans'), 'nobody deletes the trace';
  assert pg_temp.refused('update public.spans set error = null'), 'nobody changes the trace';
end $$;

rollback;

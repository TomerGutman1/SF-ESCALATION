-- Checks the approval rules inside a transaction that is rolled back. Any failure raises an error.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'approver@test.example'),
  ('00000000-0000-0000-0000-00000000000b', 'stranger@test.example');
insert into public.approvers values ('00000000-0000-0000-0000-00000000000a');
insert into public.server_tokens values (encode(sha256('test-token'), 'hex'));

create function pg_temp.refused(command text) returns boolean language plpgsql as $$
begin
  execute command;
  return false;
exception when others then
  return true;
end $$;

create temp table ids (first uuid, second uuid);
grant select, insert on ids to anon, authenticated;

set local role anon;
do $$
declare
  brief jsonb := '{"actions": [{"type": "create_task", "value": "Call", "reason": "r"}, {"type": "add_comment", "value": "Hi", "reason": "r"}]}';
  run uuid := '00000000-0000-0000-0000-000000000001';
  made jsonb;
begin
  assert pg_temp.refused(format('select public.propose_actions(%L, %L, %L)', run, '00001165', brief)), 'no token must be refused';
  perform set_config('request.headers', '{"x-desk-token": "wrong"}', true);
  assert pg_temp.refused(format('select public.propose_actions(%L, %L, %L)', run, '00001165', brief)), 'a wrong token must be refused';

  perform set_config('request.headers', '{"x-desk-token": "test-token"}', true);
  made := public.propose_actions(run, '00001165', brief);
  assert jsonb_array_length(made) = 2, 'two actions are stored';
  assert public.propose_actions(run, '00001165', brief) = made, 'a repeated call changes nothing';
  insert into ids values ((made -> 0 ->> 'id')::uuid, (made -> 1 ->> 'id')::uuid);

  assert public.claim_action((made -> 0 ->> 'id')::uuid) ->> 'status' = 'proposed', 'an open proposal cannot be claimed';
  assert public.claim_action(gen_random_uuid()) ->> 'status' = 'unknown', 'an invented id cannot be claimed';
  assert pg_temp.refused(format('select public.decide_action(%L, true)', made -> 0 ->> 'id')), 'the server token cannot approve';
  assert pg_temp.refused('update public.actions set status = ''approved'''), 'the public key cannot write the table';
  assert pg_temp.refused('select * from public.actions'), 'the public key cannot read the table';
end $$;

set local role authenticated;
do $$
declare
  one uuid := (select first from ids);
  two uuid := (select second from ids);
begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000b"}', true);
  assert pg_temp.refused(format('select public.decide_action(%L, true)', one)), 'a stranger cannot approve';
  assert (select count(*) from public.actions) = 0, 'a stranger sees nothing';

  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000a"}', true);
  assert (select count(*) from public.actions) = 2, 'an approver sees the actions';
  assert public.decide_action(one, true, 'Call Ingrid') = 'approved', 'an approver can edit and approve';
  assert public.decide_action(two, false) = 'rejected', 'an approver can reject';
  assert pg_temp.refused(format('select public.decide_action(%L, true)', two)), 'a decision is final';
  assert pg_temp.refused('update public.actions set status = ''approved'''), 'an approver cannot write the table directly';
end $$;

set local role anon;
do $$
declare
  one uuid := (select first from ids);
  claim jsonb;
begin
  claim := public.claim_action(one);
  assert claim ->> 'status' = 'claimed' and claim ->> 'value' = 'Call Ingrid', 'the approved text is what gets written';
  assert claim ->> 'case_number' = '00001165', 'the case comes from the approval';
  assert public.claim_action(one) ->> 'status' = 'applying', 'a second caller must wait';
  perform public.finish_action(one, '00T1');
  assert public.claim_action(one) = '{"status": "applied", "record_id": "00T1"}', 'an applied action is not claimed again';
  assert public.claim_action((select second from ids)) ->> 'status' = 'rejected', 'a rejected action cannot be claimed';
end $$;

rollback;

-- Proposed actions, the decision of a person on each one, and what was written.
-- The agent and the MCP server share a server token. The token can propose and carry out an action,
-- but it can never approve one: that takes a signed-in person who is listed as an approver.

create table public.runs (
  id uuid primary key,
  case_number text not null check (case_number ~ '^\d{8}$'),
  brief jsonb not null,
  created_at timestamptz not null default now()
);

create table public.actions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.runs (id),
  place int not null,
  type text not null check (type in ('add_comment', 'update_status', 'update_priority', 'create_task')),
  proposed_value text not null,
  reason text not null,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected', 'applying', 'applied')),
  -- The text a person approved. It can differ from the proposal, and only this text is written.
  approved_value text,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  claimed_at timestamptz,
  record_id text,
  applied_at timestamptz,
  unique (run_id, place),
  check (status in ('proposed', 'rejected') or (approved_value is not null and decided_by is not null and decided_at is not null))
);

create table public.approvers (user_id uuid primary key references auth.users (id) on delete cascade);
create table public.server_tokens (sha256 text primary key, created_at timestamptz not null default now());

alter table public.runs enable row level security;
alter table public.actions enable row level security;
alter table public.approvers enable row level security;
alter table public.server_tokens enable row level security;
revoke all on public.runs, public.actions, public.approvers, public.server_tokens from anon, authenticated;

create function public.is_approver() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.approvers where user_id = (select auth.uid())) $$;

grant select on public.runs, public.actions to authenticated;
create policy "approvers read runs" on public.runs for select to authenticated using ((select public.is_approver()));
create policy "approvers read actions" on public.actions for select to authenticated using ((select public.is_approver()));

create function public.require_server_token() returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  token text := nullif(current_setting('request.headers', true), '')::json ->> 'x-desk-token';
begin
  if token is null or not exists (
    select 1 from public.server_tokens where sha256 = encode(sha256(convert_to(token, 'UTF8')), 'hex')
  ) then
    raise exception 'The server token is missing or wrong.' using errcode = '42501';
  end if;
end $$;

-- Store a brief and its proposed actions. Calling it again with the same run changes nothing.
create function public.propose_actions(p_run uuid, p_case_number text, p_brief jsonb) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform public.require_server_token();
  insert into public.runs (id, case_number, brief) values (p_run, p_case_number, p_brief) on conflict (id) do nothing;
  if found then
    insert into public.actions (run_id, place, type, proposed_value, reason)
    select p_run, item.place, item.action ->> 'type', item.action ->> 'value', item.action ->> 'reason'
    from jsonb_array_elements(p_brief -> 'actions') with ordinality as item (action, place);
  end if;
  return public.run_actions(p_run);
end $$;

create function public.run_actions(p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_server_token();
  return coalesce(
    (select jsonb_agg(jsonb_build_object('id', id, 'type', type, 'status', status, 'record_id', record_id) order by place)
     from public.actions where run_id = p_run),
    '[]'::jsonb
  );
end $$;

-- The decision of a person. It is final: a decided action cannot be decided again.
create function public.decide_action(p_action uuid, p_approve boolean, p_value text default null) returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  result text;
begin
  if not public.is_approver() then
    raise exception 'Only an approver can decide.' using errcode = '42501';
  end if;
  update public.actions set
    status = case when p_approve then 'approved' else 'rejected' end,
    approved_value = case when p_approve then coalesce(nullif(trim(p_value), ''), proposed_value) end,
    decided_by = auth.uid(),
    decided_at = now()
  where id = p_action and status = 'proposed'
  returning status into result;
  if result is null then
    raise exception 'This action was already decided or does not exist.';
  end if;
  return result;
end $$;

-- Take an approved action, so that two callers cannot write it at the same time.
-- A claim that was never finished can be taken again after two minutes. The server looks for an earlier write first.
create function public.claim_action(p_action uuid) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  found_action public.actions;
begin
  perform public.require_server_token();
  select * into found_action from public.actions where id = p_action for update;
  if not found then
    return jsonb_build_object('status', 'unknown');
  end if;
  if found_action.status = 'approved'
    or (found_action.status = 'applying' and found_action.claimed_at < now() - interval '2 minutes') then
    update public.actions set status = 'applying', claimed_at = now() where id = p_action;
    return jsonb_build_object(
      'status', 'claimed',
      'type', found_action.type,
      'value', found_action.approved_value,
      'case_number', (select case_number from public.runs where id = found_action.run_id)
    );
  end if;
  return jsonb_build_object('status', found_action.status, 'record_id', found_action.record_id);
end $$;

create function public.finish_action(p_action uuid, p_record_id text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform public.require_server_token();
  update public.actions set status = 'applied', record_id = p_record_id, applied_at = now()
  where id = p_action and status = 'applying';
end $$;

revoke all on function public.is_approver, public.require_server_token, public.propose_actions, public.run_actions,
  public.decide_action, public.claim_action, public.finish_action from public, anon, authenticated;
grant execute on function public.is_approver, public.decide_action to authenticated;
grant execute on function public.propose_actions, public.run_actions, public.claim_action, public.finish_action to anon;

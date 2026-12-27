-- The trace of every job. A span is one try, graph step, model call or tool call, with its time, cost and error.
-- The trace id of a job is its run_id. Attributes have the names of the OpenTelemetry conventions for generative AI.
-- The agent adds spans with the server token. Approvers read them. Nobody changes them.

create table public.spans (
  span_id text primary key check (span_id ~ '^[0-9a-f]{16}$'),
  parent_span_id text,
  job_id bigint not null references public.jobs,
  name text not null,
  started_at timestamptz not null,
  ms int not null,
  cost_usd numeric,
  error text,
  attributes jsonb not null default '{}'
);
create index spans_of_job on public.spans (job_id, started_at);

alter table public.spans enable row level security;
revoke all on public.spans from anon, authenticated;
grant select on public.spans to authenticated;
create policy "approvers read spans" on public.spans for select to authenticated using ((select public.is_approver()));

create function public.record_spans(p_job bigint, p_spans jsonb) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform public.require_server_token();
  insert into public.spans (span_id, parent_span_id, job_id, name, started_at, ms, cost_usd, error, attributes)
  select s.span_id, s.parent_span_id, p_job, s.name, s.started_at, s.ms, s.cost_usd, s.error, coalesce(s.attributes, '{}')
  from jsonb_to_recordset(p_spans) as s (span_id text, parent_span_id text, name text, started_at timestamptz, ms int,
    cost_usd numeric, error text, attributes jsonb)
  on conflict (span_id) do nothing;
end $$;
revoke all on function public.record_spans from public, anon, authenticated;
grant execute on function public.record_spans to anon;

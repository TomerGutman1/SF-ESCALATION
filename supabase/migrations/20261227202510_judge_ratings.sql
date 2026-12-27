-- Answers of the agent that a person rates, to check whether a judge model agrees with people.
create table public.judge_samples (
  id text primary key,
  place int not null unique,
  content jsonb not null
);

create table public.judge_ratings (
  sample_id text not null references public.judge_samples (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  explanation int not null check (explanation between 1 and 5),
  reply int not null check (reply between 1 and 5),
  note text not null default '' check (length(note) <= 2000),
  rated_at timestamptz not null default now(),
  primary key (sample_id, user_id)
);

alter table public.judge_samples enable row level security;
alter table public.judge_ratings enable row level security;
revoke all on public.judge_samples, public.judge_ratings from anon, authenticated;
grant select on public.judge_samples to authenticated;
grant select, insert, update on public.judge_ratings to authenticated;

create policy "approvers read samples" on public.judge_samples for select to authenticated
  using ((select public.is_approver()));
create policy "approvers read their ratings" on public.judge_ratings for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_approver()));
create policy "approvers add their ratings" on public.judge_ratings for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_approver()));
create policy "approvers change their ratings" on public.judge_ratings for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_approver()))
  with check (user_id = (select auth.uid()) and (select public.is_approver()));

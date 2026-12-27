-- The answers that a person can rate. Their texts are in web/lib/samples.json, so the content here stays empty.
insert into public.judge_samples (id, place, content)
select id, place, '{}'::jsonb
from unnest(array[
  'S-CASE-148', 'S-CASE-158', 'S-CASE-111', 'S-CASE-175', 'S-CASE-162', 'S-CASE-121',
  'S-CASE-170', 'S-CASE-131', 'S-CASE-119', 'S-CASE-113', 'S-CASE-152', 'S-CASE-157'
]) with ordinality as sample (id, place)
on conflict do nothing;

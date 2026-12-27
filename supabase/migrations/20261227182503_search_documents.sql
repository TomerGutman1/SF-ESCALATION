create extension if not exists vector with schema extensions;

create table public.search_documents (
  id text primary key,
  kind text not null check (kind in ('case', 'article')),
  title text not null,
  area text not null,
  body text not null,
  words tsvector generated always as (to_tsvector('english', title || ' ' || body)) stored,
  embedding extensions.vector(384)
);

create index search_documents_words on public.search_documents using gin (words);
create index search_documents_embedding on public.search_documents
  using hnsw (embedding extensions.vector_ip_ops);

-- No policies: only the edge functions, which use the service role, can read or write.
alter table public.search_documents enable row level security;
revoke all on public.search_documents from anon, authenticated;

-- Combine the ranking by meaning with the ranking by words (reciprocal rank fusion).
-- Exact error texts match by words, and descriptions in other words match by meaning.
create function public.match_documents(
  query_text text, query_embedding extensions.vector(384), wanted_kind text, match_count int
)
returns table (id text, title text, area text, body text, similarity real)
language sql stable security invoker set search_path = ''
as $$
  with terms as (
    select to_tsquery('english', string_agg(quote_literal(lexeme), ' | ')) as query
    from unnest(to_tsvector('english', query_text))
  ),
  by_meaning as (
    select d.id, row_number() over (order by d.embedding operator(extensions.<#>) query_embedding) as place
    from public.search_documents d
    where d.kind = wanted_kind and d.embedding is not null
    order by d.embedding operator(extensions.<#>) query_embedding
    limit 20
  ),
  by_words as (
    select d.id, row_number() over (order by ts_rank_cd(d.words, terms.query) desc) as place
    from public.search_documents d, terms
    where d.kind = wanted_kind and d.words @@ terms.query
    order by ts_rank_cd(d.words, terms.query) desc
    limit 20
  )
  select d.id, d.title, d.area, d.body,
    (-(d.embedding operator(extensions.<#>) query_embedding))::real as similarity
  from public.search_documents d
  left join by_meaning m on m.id = d.id
  left join by_words w on w.id = d.id
  where m.id is not null or w.id is not null
  order by coalesce(1.0 / (60 + m.place), 0) + coalesce(1.0 / (60 + w.place), 0) desc, d.id
  limit least(match_count, 10);
$$;
revoke all on function public.match_documents from public, anon, authenticated;
grant execute on function public.match_documents to service_role;
grant select, insert, update, delete on public.search_documents to service_role;

# MCP server

Five read-only tools over stdio: `get_case_context`, `get_revenue_exposure`, `find_similar_cases`, `search_knowledge` and `get_engineering_status`.

One tool writes: `apply_approved_action`. It takes only an action id. The server asks the approvals table in Supabase whether a signed-in person approved that action, and writes the approved text to the approved case. Without an approval it refuses. It needs `DESK_TOKEN`; only the SHA-256 of that token is stored in `public.server_tokens`.

It needs Node.js 22.18 or later and the variables in `.env.example`. Set `AS_OF=2026-12-27T09:00:00Z` for the sample data, because its deadlines are relative to that moment.

```sh
npm install
npm test
npm start
```

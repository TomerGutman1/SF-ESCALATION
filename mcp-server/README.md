# MCP server

Five read-only tools over stdio: `get_case_context`, `get_revenue_exposure`, `find_similar_cases`, `search_knowledge` and `get_engineering_status`.

It needs Node.js 22.18 or later and the variables in `.env.example`. Set `AS_OF=2026-12-27T09:00:00Z` for the sample data, because its deadlines are relative to that moment.

```sh
npm install
npm test
npm start
```

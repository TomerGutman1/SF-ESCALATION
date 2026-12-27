# Approval screen

A static Next.js site. A person signs in with a link sent by email, reads the brief and approves, edits or rejects each change. Only people in `public.approvers` see any case, and the database checks this, not the page.

```sh
npm install
npm test
NEXT_PUBLIC_SUPABASE_URL=... NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... npm run dev
```

A push to `main` publishes it to GitHub Pages. An approved change is written when the agent continues: `python agent/run.py --resume RUN_ID`.

// Fill the search index from the repository. Call it until `remaining` is 0.
// Each call embeds only a few texts, because one call has a small CPU budget.
import { withSupabase } from "npm:@supabase/server@^1";

const SOURCE =
  "https://raw.githubusercontent.com/TomerGutman1/SF-ESCALATION/main/data/search_documents.json";
const BATCH = 8;
const model = new Supabase.ai.Session("gte-small");

export default {
  fetch: withSupabase({ auth: "publishable" }, async (req, ctx) => {
    const db = ctx.supabaseAdmin;
    const { refresh = false } = await req.json().catch(() => ({}));

    if (refresh) {
      // The address is cached for minutes, so make it new on each refresh.
      const answer = await fetch(`${SOURCE}?at=${Date.now()}`);
      if (!answer.ok) return Response.json({ error: `source: ${answer.status}` }, { status: 502 });
      const documents = await answer.json();
      const { data: stored, error } = await db.from("search_documents").select("id, title, body");
      if (error) return Response.json({ error: error.message }, { status: 500 });

      const known = new Map(stored.map((d) => [d.id, d.title + d.body]));
      // A changed text loses its embedding, so that it is made again below.
      const changed = documents
        .filter((d) => known.get(d.id) !== d.title + d.body)
        .map((d) => ({ ...d, embedding: null }));
      if (changed.length) {
        const { error } = await db.from("search_documents").upsert(changed);
        if (error) return Response.json({ error: error.message }, { status: 500 });
      }
      const wanted = new Set(documents.map((d) => d.id));
      const stale = stored.map((d) => d.id).filter((id) => !wanted.has(id));
      if (stale.length) await db.from("search_documents").delete().in("id", stale);
    }

    const { data: pending, count, error } = await db
      .from("search_documents")
      .select("id, title, body", { count: "exact" })
      .is("embedding", null)
      .limit(BATCH);
    if (error) return Response.json({ error: error.message }, { status: 500 });

    for (const d of pending) {
      const vector = await model.run(`${d.title}\n${d.body}`, { mean_pool: true, normalize: true });
      const { error } = await db
        .from("search_documents")
        .update({ embedding: JSON.stringify(vector) })
        .eq("id", d.id);
      if (error) return Response.json({ error: error.message }, { status: 500 });
    }
    return Response.json({ embedded: pending.length, remaining: (count ?? 0) - pending.length });
  }),
};

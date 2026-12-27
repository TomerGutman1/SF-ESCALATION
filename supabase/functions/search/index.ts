// Search solved cases or articles by meaning and by words. Read only.
import { withSupabase } from "npm:@supabase/server@^1";

const model = new Supabase.ai.Session("gte-small");

export default {
  fetch: withSupabase({ auth: "publishable" }, async (req, ctx) => {
    const { query, kind, limit = 5 } = await req.json().catch(() => ({}));
    if (typeof query !== "string" || !query.trim() || query.length > 2000) {
      return Response.json({ error: "query must be 1 to 2000 characters" }, { status: 400 });
    }
    if (kind !== "case" && kind !== "article") {
      return Response.json({ error: "kind must be case or article" }, { status: 400 });
    }
    const vector = await model.run(query, { mean_pool: true, normalize: true });
    const { data, error } = await ctx.supabaseAdmin.rpc("match_documents", {
      query_text: query,
      query_embedding: JSON.stringify(vector),
      wanted_kind: kind,
      match_count: Math.min(Math.max(Number(limit) || 5, 1), 10),
    });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ results: data });
  }),
};

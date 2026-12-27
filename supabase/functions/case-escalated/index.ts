// Receive the signed events of Salesforce and put them in the queue. An event that came before starts nothing.
import { withSupabase } from "npm:@supabase/server@^1";
import { readEvents } from "./verify.ts";

export default {
  fetch: withSupabase({ auth: "publishable" }, async (req, ctx) => {
    const events = await readEvents(await req.text(), req.headers.get("x-desk-signature"));
    if (!events) return Response.json({ error: "The message is not signed by Salesforce or is too old." }, { status: 401 });
    let started = 0;
    for (const event of events) {
      const { data, error } = await ctx.supabaseAdmin.rpc("enqueue_job", {
        p_event: event.id,
        p_case_number: event.case_number,
      });
      // Salesforce sends the whole message again. The events that are already stored then start nothing.
      if (error) return Response.json({ error: error.message }, { status: 500 });
      if (data) started++;
    }
    return Response.json({ received: events.length, started });
  }),
};

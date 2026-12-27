"use client";

import { createClient, type Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { ActionCard } from "./action-card";
import { Brief } from "./brief";
import { dateText, waiting, type Run } from "../lib/desk";

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
const REFRESH_MS = 10_000;

export default function Page() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  return (
    <>
      <header className="top">
        <strong>Escalation Desk</strong>
        {session && <button className="quiet" onClick={() => supabase.auth.signOut()}>Sign out</button>}
      </header>
      <main>
        {session === undefined ? <p role="status">Loading…</p> : session ? <Desk key={session.user.id} /> : <SignIn />}
      </main>
    </>
  );
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    setState("sending");
    setError(null);
    const { error: failure } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin + window.location.pathname },
    });
    setError(failure?.message ?? null);
    setState(failure ? "idle" : "sent");
  }

  if (state === "sent") {
    return (
      <section className="card">
        <h1>Check your email</h1>
        <p>We sent a sign-in link to <strong>{email}</strong>. Open it on this device.</p>
        <button className="quiet" onClick={() => setState("idle")}>Use another address</button>
      </section>
    );
  }
  return (
    <section className="card">
      <h1>Sign in</h1>
      <p>You get a link by email. There is no password.</p>
      <form onSubmit={send}>
        <label htmlFor="email">Email address</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="primary" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send me a link"}</button>
      </form>
      {error && <p role="alert" className="error">The link was not sent: {error}</p>}
    </section>
  );
}

function Desk() {
  const [approver, setApprover] = useState<boolean | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const allowed = await supabase.rpc("is_approver");
    if (allowed.error) return setError(allowed.error.message);
    setApprover(allowed.data);
    if (!allowed.data) return;
    const { data, error: failure } = await supabase
      .from("runs")
      .select("id, case_number, created_at, brief, actions(id, place, type, proposed_value, approved_value, reason, status, record_id)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (failure) return setError(failure.message);
    setError(null);
    setRuns((data as unknown as Run[]).map((run) => ({ ...run, actions: [...run.actions].sort((a, b) => a.place - b.place) })));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // The open case is part of the address, so the back button and a shared link work.
  useEffect(() => {
    const read = () => setChosen(new URLSearchParams(window.location.search).get("run"));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const open = (id: string | null) => {
    window.history.pushState(null, "", id ? `?run=${id}` : window.location.pathname);
    setChosen(id);
    window.scrollTo(0, 0);
  };

  const decide = useCallback(
    async (actionId: string, approve: boolean, value?: string) => {
      const { error: failure } = await supabase.rpc("decide_action", { p_action: actionId, p_approve: approve, p_value: value ?? null });
      await load();
      return failure?.message ?? null;
    },
    [load],
  );

  const problem = error && <p role="alert" className="error">Could not load the cases: {error}</p>;
  if (approver === false) {
    return (
      <section className="card">
        <h1>You are signed in</h1>
        <p>Your address is not on the list of approvers yet. Ask the owner of this desk to add you. This page updates by itself.</p>
      </section>
    );
  }
  if (!runs) return problem || <p role="status">Loading…</p>;

  const run = runs.find((item) => item.id === chosen);
  if (!run) return <>{problem}<CaseList runs={runs} open={open} /></>;

  const left = waiting(run);
  return (
    <>
      {problem}
      <button className="quiet back" onClick={() => open(null)}>← All cases</button>
      <Brief run={run} />
      <section aria-labelledby="decide">
        <h2 id="decide">Your decision</h2>
        <p role="status">
          {run.actions.length === 0
            ? "The agent suggests no changes in Salesforce."
            : left
              ? `${left} of ${run.actions.length} suggested changes ${left === 1 ? "waits" : "wait"} for you. Nothing is written to Salesforce unless you approve it.`
              : "You have decided on every change. There is nothing more to do here."}
        </p>
        {run.actions.map((action) => (
          <ActionCard key={action.id} action={action} caseLink={run.brief.facts?.link} decide={decide} />
        ))}
      </section>
    </>
  );
}

function CaseList({ runs, open }: { runs: Run[]; open: (id: string) => void }) {
  return (
    <>
      <h1>Escalated cases</h1>
      <p>The agent investigated these cases. Open one to read what it found and decide what is written to Salesforce.</p>
      {runs.length === 0 && <p className="card">No cases yet. A case shows up here when the agent has finished its investigation.</p>}
      <ul className="cases">
        {[...runs].sort((a, b) => Number(waiting(b) > 0) - Number(waiting(a) > 0)).map((run) => {
          const left = waiting(run);
          const facts = run.brief.facts;
          return (
            <li key={run.id}>
              <button className="card case" onClick={() => open(run.id)}>
                <span className={left ? "tag wait" : "tag"}>{left ? `${left} to decide` : "Decided"}</span>
                <strong>{facts?.subject ?? `Case ${run.case_number}`}</strong>
                <span className="small">
                  {[facts?.account?.name, `Case ${run.case_number}`, dateText(run.created_at)].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

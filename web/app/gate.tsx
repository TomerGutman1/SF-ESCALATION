"use client";

import { createClient, type Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

export const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);

/** The frame of every page. It shows the page only to a person who is signed in. */
export function Gate({ children }: { children: React.ReactNode }) {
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
        {session === undefined ? <p role="status">Loading…</p> : session ? <div key={session.user.id}>{children}</div> : <SignIn />}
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

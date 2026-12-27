"use client";

import { createClient, type Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { tokenOf } from "../lib/desk";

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
        <p>We sent a sign-in link to <strong>{email}</strong>. Open it here, or copy it and paste it below.</p>
        <PasteLink />
        <button className="quiet" onClick={() => setState("idle")}>Use another address</button>
      </section>
    );
  }
  return (
    <section className="card">
      <h1>Sign in</h1>
      <p>This desk is for approvers. You get a link by email. There is no password.</p>
      <p>Only looking? <a href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/demo/`}>See a finished case</a>, no account needed.</p>
      <form onSubmit={send}>
        <label htmlFor="email">Email address</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="primary" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send me a link"}</button>
      </form>
      {error && <p role="alert" className="error">The link was not sent: {error}</p>}
      <details>
        <summary>I have a link already</summary>
        <PasteLink />
      </details>
    </section>
  );
}

/** A mail app can open the link in another browser, and the sign-in is then saved there. A pasted link signs in here. */
function PasteLink() {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function use(event: React.FormEvent) {
    event.preventDefault();
    const token = tokenOf(link, new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host);
    if (!token) return setError("This is not a sign-in link. Hold the link in the email and choose Copy.");
    setBusy(true);
    const { error: failure } = await supabase.auth.verifyOtp({ token_hash: token, type: "email" });
    setError(failure ? `The link did not work: ${failure.message}. A link works once.` : null);
    setBusy(false);
  }

  return (
    <form onSubmit={use}>
      <label htmlFor="link">Sign-in link from the email</label>
      <input id="link" type="url" autoComplete="off" required value={link} onChange={(e) => setLink(e.target.value)} />
      <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in here"}</button>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  );
}

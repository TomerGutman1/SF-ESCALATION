"use client";

import { useEffect, useState } from "react";
import { Gate, supabase } from "../gate";
import samples from "../../lib/samples.json";

const SCALE = ["Bad", "Weak", "OK", "Good", "Very good"];
const QUESTIONS = {
  explanation: "How good is the explanation?",
  reply: "Would you send this reply to the customer?",
} as const;
type Marks = { explanation: number | null; reply: number | null; note: string };
const EMPTY: Marks = { explanation: null, reply: null, note: "" };

export default function Page() {
  return <Gate><Rate /></Gate>;
}

/** Twelve answers, one at a time. Each one is saved on its own, so a person can stop and come back. */
function Rate() {
  const [saved, setSaved] = useState<Record<string, Marks> | null>(null);
  const [place, setPlace] = useState(0);
  const [marks, setMarks] = useState<Marks>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.from("judge_ratings").select("sample_id, explanation, reply, note").then(({ data, error: failure }) => {
      if (failure) return setError(`Could not load your ratings: ${failure.message}`);
      const found = Object.fromEntries(data.map((row) => [row.sample_id as string, row as unknown as Marks]));
      setSaved(found);
      const next = samples.findIndex((sample) => !found[sample.id]);
      show(next < 0 ? samples.length : next, found);
    });
  }, []);

  function show(next: number, from: Record<string, Marks>) {
    const sample = samples[next];
    setMarks((sample && from[sample.id]) || EMPTY);
    setPlace(next);
    window.scrollTo(0, 0);
  }

  async function save() {
    const { id } = samples[place];
    setBusy(true);
    const row = { sample_id: id, explanation: marks.explanation, reply: marks.reply, note: marks.note.trim() };
    const { error: failure } = await supabase.from("judge_ratings").upsert(row, { onConflict: "sample_id,user_id" });
    setBusy(false);
    if (failure) return setError(`Your rating was not saved: ${failure.message}`);
    setError(null);
    const all = { ...saved, [id]: marks };
    setSaved(all);
    show(place + 1, all);
  }

  const alert = error && <p role="alert" className="error">{error}</p>;
  if (!saved) return alert || <p role="status">Loading…</p>;
  const sample = samples[place];
  if (!sample) {
    return (
      <section className="card">
        <h1>All done, thank you</h1>
        <p>All {samples.length} ratings are saved. You can close this page.</p>
        <button onClick={() => show(0, saved)}>Look at them again</button>
      </section>
    );
  }

  return (
    <>
      <p className="small">Answer {place + 1} of {samples.length}</p>
      <h1>{sample.subject}</h1>
      <section className="card">
        <h2>The case</h2>
        <p>{sample.description}</p>
        {sample.comments.map((comment) => <blockquote key={comment}>{comment}</blockquote>)}
      </section>
      <section className="card">
        <h2>The right answer</h2>
        <p><strong>Cause:</strong> {sample.right_cause}</p>
        <p><strong>Next step:</strong> {sample.right_fix}</p>
      </section>

      <h2>What the agent wrote</h2>
      <section className="card">
        <h3>Explanation for the support engineer</h3>
        <p className="text">{sample.explanation}</p>
        <Choice name="explanation" marks={marks} setMarks={setMarks} />
      </section>
      <section className="card">
        <h3>Draft reply to the customer</h3>
        <p className="text">{sample.reply}</p>
        <Choice name="reply" marks={marks} setMarks={setMarks} />
      </section>
      <label htmlFor="note">What would you change? (optional, any language)</label>
      <textarea id="note" dir="auto" rows={2} maxLength={2000} value={marks.note} onChange={(e) => setMarks({ ...marks, note: e.target.value })} />
      {alert}
      <div className="buttons">
        <button className="primary" disabled={busy || !marks.explanation || !marks.reply} onClick={save}>
          {busy ? "Saving…" : place + 1 < samples.length ? "Save and go on" : "Save and finish"}
        </button>
        {place > 0 && <button disabled={busy} onClick={() => show(place - 1, saved)}>Back</button>}
      </div>
    </>
  );
}

function Choice({ name, marks, setMarks }: { name: keyof typeof QUESTIONS; marks: Marks; setMarks: (marks: Marks) => void }) {
  return (
    <fieldset className="scale">
      <legend>{QUESTIONS[name]}</legend>
      {SCALE.map((word, index) => (
        <label key={word}>
          <input type="radio" name={name} checked={marks[name] === index + 1} onChange={() => setMarks({ ...marks, [name]: index + 1 })} />
          <span><b>{index + 1}</b>{word}</span>
        </label>
      ))}
    </fieldset>
  );
}

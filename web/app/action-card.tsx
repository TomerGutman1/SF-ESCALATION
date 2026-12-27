import { useState } from "react";
import { ACTION_TITLES, CHOICES, problemWith, recordLink, STATUS_TEXT, type Action } from "../lib/desk";

interface Props {
  action: Action;
  caseLink?: string;
  decide: (id: string, approve: boolean, value?: string) => Promise<string | null>;
}

/** One suggested change. A decision is final, so approve and reject both ask once more. */
export function ActionCard({ action, caseLink, decide }: Props) {
  const [value, setValue] = useState(action.proposed_value);
  const [step, setStep] = useState<"look" | "edit" | "approve" | "reject">("look");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = ACTION_TITLES[action.type];
  const choices = CHOICES[action.type];
  const edited = value.trim() !== action.proposed_value.trim();

  function ask(next: "approve" | "reject") {
    const problem = next === "approve" ? problemWith(action.type, value) : null;
    setError(problem);
    if (problem) setStep("edit");
    else setStep(next);
  }

  async function confirm() {
    setBusy(true);
    const approve = step === "approve";
    const failure = await decide(action.id, approve, approve ? value.trim() : undefined);
    setBusy(false);
    setError(failure && `Your decision was not saved: ${failure}`);
    if (failure) setStep("look");
  }

  if (action.status !== "proposed") {
    const link = recordLink(caseLink, action.record_id);
    return (
      <section className="card action" aria-label={title}>
        <h3>{title}</h3>
        <p className="text">{action.approved_value ?? action.proposed_value}</p>
        <p className="small"><strong>Why:</strong> {action.reason}</p>
        <p className={`outcome ${action.status}`}>{STATUS_TEXT[action.status]}</p>
        {action.status === "applied" && link && <a href={link} target="_blank" rel="noreferrer">Open it in Salesforce</a>}
      </section>
    );
  }

  return (
    <section className="card action" aria-label={title}>
      <h3>{title}</h3>
      {step === "edit" ? (
        <>
          <label htmlFor={action.id}>{choices ? "New value" : "Text to write"}</label>
          {choices ? (
            <select id={action.id} value={value} onChange={(e) => setValue(e.target.value)}>
              {!choices.includes(value) && <option value={value}>{value}</option>}
              {choices.map((choice) => <option key={choice}>{choice}</option>)}
            </select>
          ) : (
            <textarea id={action.id} rows={action.type === "create_task" ? 3 : 9} value={value} onChange={(e) => setValue(e.target.value)} />
          )}
        </>
      ) : (
        <p className="text">{value}</p>
      )}
      <p className="small"><strong>Why:</strong> {action.reason}</p>
      {error && <p role="alert" className="error">{error}</p>}

      {step === "approve" || step === "reject" ? (
        <div className="confirm">
          <p>
            {step === "approve"
              ? `Approve this ${edited ? "edited " : ""}text? The agent will write it to Salesforce. You cannot change this later.`
              : "Reject this change? The agent cannot suggest it again in this run."}
          </p>
          <div className="buttons">
            <button className={step === "approve" ? "primary" : "danger"} disabled={busy} onClick={confirm}>
              {busy ? "Saving…" : step === "approve" ? "Yes, approve" : "Yes, reject"}
            </button>
            <button disabled={busy} onClick={() => setStep("look")}>Go back</button>
          </div>
        </div>
      ) : (
        <div className="buttons">
          <button className="primary" onClick={() => ask("approve")}>{edited ? "Approve edited text" : "Approve"}</button>
          {step === "look" ? (
            <button onClick={() => setStep("edit")}>Edit</button>
          ) : (
            <button onClick={() => { setValue(action.proposed_value); setError(null); setStep("look"); }}>Undo my edit</button>
          )}
          <button onClick={() => ask("reject")}>Reject</button>
        </div>
      )}
    </section>
  );
}

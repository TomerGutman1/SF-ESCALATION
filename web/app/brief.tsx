import { useState } from "react";
import { dateText, money, safeLink, sourceName, type Run } from "../lib/desk";

/** The whole investigation on one page: conclusion first, then the evidence behind it. */
export function Brief({ run, open = false }: { run: Run; open?: boolean }) {
  const { brief } = run;
  const facts = brief.facts ?? {};
  const caseLink = safeLink(facts.link);
  const deadline = facts.response_deadline;
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(brief.reply);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <article>
      <p className="small">
        {[facts.account?.name, `Case ${run.case_number}`, facts.priority && `${facts.priority} priority`].filter(Boolean).join(" · ")}
      </p>
      <h1>{facts.subject ?? `Case ${run.case_number}`}</h1>

      {(deadline || facts.amount_at_stake != null) && (
        <dl className="facts">
          {deadline && (
            <div>
              <dt>Response due</dt>
              <dd>{dateText(deadline.due_at, true)}</dd>
              {deadline.overdue && <dd className="late">Overdue</dd>}
            </div>
          )}
          {facts.amount_at_stake != null && (
            <div>
              <dt>Renewal at stake</dt>
              <dd>{money(facts.amount_at_stake, facts.currency)}</dd>
              {facts.next_renewal_date && <dd className="small">Renews {dateText(facts.next_renewal_date)}</dd>}
            </div>
          )}
        </dl>
      )}

      <section className="card">
        <h2>{brief.status === "cause_found" ? "Likely cause" : "The cause is not proven yet"}</h2>
        <p>{brief.explanation}</p>
        {brief.missing.length > 0 && (
          <>
            <h3>What is missing</h3>
            <ul>{brief.missing.map((item) => <li key={item}>{item}</li>)}</ul>
          </>
        )}
        {!!brief.problems?.length && (
          <div className="warning">
            <strong>Check these points yourself</strong>
            <ul>{brief.problems.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        )}
      </section>

      {facts.description && (
        <details className="card" open={open}>
          <summary>What the customer wrote</summary>
          <p className="text">{facts.description}</p>
          {caseLink && <a href={caseLink} target="_blank" rel="noreferrer">Open the case in Salesforce</a>}
        </details>
      )}

      <details className="card" open={open}>
        <summary>Evidence ({brief.claims.length})</summary>
        <ol className="claims">
          {brief.claims.map((claim, index) => {
            const link = safeLink(claim.source);
            const name = sourceName(claim.source, facts.link);
            return (
              <li key={index}>
                {claim.text}
                <blockquote>{claim.quote}</blockquote>
                {link ? <a href={link} target="_blank" rel="noreferrer">{name}</a> : <span className="small">{name}</span>}
              </li>
            );
          })}
        </ol>
      </details>

      <details className="card">
        <summary>Draft reply to {facts.contact?.name ?? "the customer"}</summary>
        <p className="small">This desk never sends it. Copy it if you want to use it.</p>
        <p className="text">{brief.reply}</p>
        <button onClick={copy}>Copy the reply</button>
        <span role="status" className="small"> {copied === "copied" ? "Copied" : copied === "failed" ? "Could not copy. Select the text instead." : ""}</span>
      </details>
    </article>
  );
}

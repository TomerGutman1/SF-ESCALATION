"use client";

import { useEffect, useState } from "react";
import { Gate, supabase } from "../gate";
import { dateText } from "../../lib/desk";
import { cost, duration, failure, JOB_TEXT, rows, totals, type Job, type Row } from "../../lib/trace";

const REFRESH_MS = 10_000;

export default function Page() {
  return <Gate><Runs /></Gate>;
}

/** What the agent did in each run. Only approvers get rows; the database decides that. */
function Runs() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      const { data, error: failed } = await supabase
        .from("jobs")
        .select("id, case_number, status, created_at, error, spans(span_id, parent_span_id, name, started_at, ms, cost_usd, error, attributes)")
        .order("id", { ascending: false })
        .limit(30);
      setError(failed?.message ?? null);
      if (data) setJobs(data as unknown as Job[]);
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <h1>Agent runs</h1>
      <p>Every run that an escalated case started: its steps, time, cost and errors. <a href="../">Back to the cases</a></p>
      {error && <p role="alert" className="error">Could not load the runs: {error}</p>}
      {!jobs && !error && <p role="status">Loading…</p>}
      {jobs?.length === 0 && <p className="card">No runs to show. Only approvers can see them.</p>}
      {jobs?.map((job) => <JobCard key={job.id} job={job} />)}
    </>
  );
}

function JobCard({ job }: { job: Job }) {
  const { tries, ms, cost: spent } = totals(job.spans);
  const problem = failure(job.spans);
  return (
    <section className="card" aria-label={`Case ${job.case_number}`}>
      <p className="small">{dateText(job.created_at, true)}</p>
      <h2>Case {job.case_number}</h2>
      <p>{JOB_TEXT[job.status]}{tries > 0 && ` · ${duration(ms)} of work · ${cost(spent)}`}</p>
      {problem && (
        <div className="warning">
          <strong>{problem.recovered ? "A try failed, and a later one worked." : "The last try failed."}</strong>
          <p>Where: {problem.where}</p>
          <p className="text">{problem.error}</p>
        </div>
      )}
      {tries === 0 ? <p className="small">No steps were recorded.</p> : (
        <details>
          <summary>Steps</summary>
          <ol className="trace">{rows(job.spans).map((row) => <Step key={row.span_id} row={row} />)}</ol>
        </details>
      )}
    </section>
  );
}

function Step({ row }: { row: Row }) {
  const details = [row.attributes["gen_ai.tool.call.arguments"], row.attributes["gen_ai.tool.call.result"]]
    .filter(Boolean)
    .map((part) => (typeof part === "string" ? part : JSON.stringify(part)));
  const tokens = row.attributes["gen_ai.usage.input_tokens"];
  const facts = [
    duration(row.ms),
    row.cost_usd !== null && cost(Number(row.cost_usd)),
    tokens !== undefined && `${tokens} tokens in, ${row.attributes["gen_ai.usage.output_tokens"]} out`,
    row.attributes["desk.paused"] === true && "paused for the decision",
  ].filter(Boolean).join(" · ");
  return (
    <li style={{ marginInlineStart: `${row.depth}rem` }}>
      <span className={row.error ? "error" : undefined}>{row.name}</span> <span className="small">{facts}</span>
      {row.error && <p className="small error">{row.error}</p>}
      {details.length > 0 && (
        <details>
          <summary className="small">Input and result</summary>
          <blockquote>{details.join("\n\n")}</blockquote>
        </details>
      )}
    </li>
  );
}

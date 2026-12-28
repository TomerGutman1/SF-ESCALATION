"use client";

import { useEffect, useState } from "react";
import { Gate, supabase } from "../gate";
import { dateText } from "../../lib/desk";
import { summarize, type Metric, type MetricRow } from "../../lib/metrics";
import { cost, duration } from "../../lib/trace";

export default function Page() {
  return <Gate><MetricsPage /></Gate>;
}

const seconds = (value: number) => duration(value * 1000);

/** Numbers about the agent at work. Each one is computed from the rows listed below it. */
function MetricsPage() {
  const [rows, setRows] = useState<MetricRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.from("job_metrics").select("*").order("id").then(({ data, error: failed }) => {
      setError(failed?.message ?? null);
      if (data) setRows(data as MetricRow[]);
    });
  }, []);

  return (
    <>
      <h1>Metrics</h1>
      <p>Computed from the stored runs listed under each group. <a href="../">Back to the cases</a></p>
      {error && <p role="alert" className="error">Could not load the metrics: {error}</p>}
      {!rows && !error && <p role="status">Loading…</p>}
      {rows && (
        <>
          <Group title="Normal use" rows={rows.filter((row) => !row.test_note)} empty="No case came in outside a test yet, so nothing is measured." />
          <Group title="Test runs" rows={rows.filter((row) => row.test_note)} empty="No test runs are stored." />
          <section className="card" aria-labelledby="meaning">
            <h2 id="meaning">What the numbers mean</h2>
            <ul className="course">
              <li><strong>Handled:</strong> a person decided on every change and the agent finished.</li>
              <li><strong>Time to brief:</strong> from the moment the escalation reached us until the brief was saved. The middle value of the runs. It includes failed tries and waiting for the server.</li>
              <li><strong>Cost per case:</strong> the average model cost of the runs with a stored cost, failed tries included. Hosting is not included.</li>
              <li><strong>Decisions:</strong> counted per suggested change, not per case. An edit means that the approved text differs from the suggestion.</li>
            </ul>
          </section>
        </>
      )}
    </>
  );
}

function Group({ title, rows, empty }: { title: string; rows: MetricRow[]; empty: string }) {
  const metrics = summarize(rows);
  return (
    <section className="card" aria-label={title}>
      <h2>{title}</h2>
      {rows.length === 0 && <p>{empty}</p>}
      <dl className="facts">
        <Tile name="Escalations handled" metric={metrics.handled} basis={(from) => `of ${from} started`} />
        <Tile name="Time to brief" metric={metrics.secondsToBrief} show={seconds} />
        <Tile name="Cost per case" metric={metrics.costPerCase} show={cost} />
        <Tile name="Approved without edits" metric={metrics.approvedAsIs} />
        <Tile name="Edited, then approved" metric={metrics.edited} />
        <Tile name="Rejected" metric={metrics.rejected} />
      </dl>
      {rows.length > 0 && (
        <details>
          <summary>The stored runs behind these numbers</summary>
          <ul className="trace">{rows.map((row) => <StoredRun key={row.id} row={row} />)}</ul>
          <p className="small"><a href="../runs/">See the steps of each run</a></p>
        </details>
      )}
    </section>
  );
}

const inRuns = (from: number) => `from ${from} ${from === 1 ? "run" : "runs"}`;

function Tile({ name, metric, show = String, basis = inRuns }: {
  name: string; metric: Metric; show?: (value: number) => string; basis?: (from: number) => string;
}) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{metric.value === null ? "–" : show(metric.value)}</dd>
      <dd className="small">{metric.value === null ? "Not measured" : basis(metric.from)}</dd>
    </div>
  );
}

function StoredRun({ row }: { row: MetricRow }) {
  return (
    <li>
      <strong>Case {row.case_number}</strong> <span className="small">job {row.id} · {dateText(row.escalated_at, true)}</span>
      {row.test_note && <p className="small">Test: {row.test_note}</p>}
      <p className="small">
        {row.status === "done" ? "Handled" : `Not handled, status ${row.status}`}
        {" · "}{row.seconds_to_brief === null ? "no brief" : `brief after ${seconds(row.seconds_to_brief)}`}
        {" · "}{row.cost_usd === null ? "cost not stored" : cost(row.cost_usd)}
        {" · "}{row.approved_as_is} approved as is, {row.edited} edited, {row.rejected} rejected, {row.waiting} waiting
      </p>
    </li>
  );
}

// How the numbers of the metrics page come from the rows of public.job_metrics.

export interface MetricRow {
  id: number;
  case_number: string;
  status: string;
  test_note: string | null;
  escalated_at: string;
  seconds_to_brief: number | null;
  cost_usd: number | null;
  waiting: number;
  approved_as_is: number;
  edited: number;
  rejected: number;
}

export interface Metric {
  value: number | null; // null: not measured
  from: number; // how many runs the value rests on
}

export interface Metrics {
  handled: Metric;
  secondsToBrief: Metric;
  costPerCase: Metric;
  approvedAsIs: Metric;
  edited: Metric;
  rejected: Metric;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** A run is handled when a person has decided on every change and the agent has finished. */
export function summarize(rows: MetricRow[]): Metrics {
  const measured = (key: "seconds_to_brief" | "cost_usd") => rows.map((row) => row[key]).filter((value) => value !== null);
  const briefs = measured("seconds_to_brief");
  const costs = measured("cost_usd");
  const decided = rows.filter((row) => row.approved_as_is + row.edited + row.rejected > 0);
  const decisions = (key: "approved_as_is" | "edited" | "rejected"): Metric => ({
    value: decided.length ? decided.reduce((sum, row) => sum + row[key], 0) : null,
    from: decided.length,
  });
  return {
    handled: { value: rows.length ? rows.filter((row) => row.status === "done").length : null, from: rows.length },
    secondsToBrief: { value: median(briefs), from: briefs.length },
    costPerCase: { value: costs.length ? costs.reduce((sum, value) => sum + value, 0) / costs.length : null, from: costs.length },
    approvedAsIs: decisions("approved_as_is"),
    edited: decisions("edited"),
    rejected: decisions("rejected"),
  };
}

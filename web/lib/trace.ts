// The rules of the run log that need no browser: how spans become a tree, a total and an explanation.

export interface Span {
  span_id: string;
  parent_span_id: string | null;
  name: string;
  started_at: string;
  ms: number;
  cost_usd: number | null;
  error: string | null;
  attributes: Record<string, unknown>;
}

export interface Job {
  id: number;
  case_number: string;
  status: "queued" | "running" | "waiting" | "done" | "skipped" | "failed";
  created_at: string;
  error: string | null;
  spans: Span[];
}

export const JOB_TEXT: Record<Job["status"], string> = {
  queued: "In the queue",
  running: "Running",
  waiting: "Waits for a decision",
  done: "Done",
  skipped: "Skipped, the case is not escalated",
  failed: "Failed",
};

export type Row = Span & { depth: number };

/** Parents before children, each group in the order of time. A span whose parent was lost still shows, at the top. */
export function rows(spans: Span[]): Row[] {
  const known = new Set(spans.map((span) => span.span_id));
  const children = new Map<string | null, Span[]>();
  for (const span of [...spans].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    const parent = span.parent_span_id && known.has(span.parent_span_id) ? span.parent_span_id : null;
    children.set(parent, [...(children.get(parent) ?? []), span]);
  }
  const walk = (parent: string | null, depth: number): Row[] =>
    (children.get(parent) ?? []).flatMap((span) => [{ ...span, depth }, ...walk(span.span_id, depth + 1)]);
  return walk(null, 0);
}

const isTry = (span: Span) => span.attributes["gen_ai.operation.name"] === "invoke_agent";

/** Working time and cost. The time a run waits for a person is not in a span, so it does not count. */
export function totals(spans: Span[]) {
  const tries = spans.filter(isTry);
  return {
    tries: tries.length,
    ms: tries.reduce((sum, span) => sum + span.ms, 0),
    cost: spans.reduce((sum, span) => sum + Number(span.cost_usd ?? 0), 0),
  };
}

/** The last failed try at its source: the deepest span that failed, and the step around it. */
export function failure(spans: Span[]): { where: string; error: string; recovered: boolean } | null {
  const ordered = rows(spans);
  const tries = ordered.filter(isTry);
  const bad = tries.filter((row) => row.error).at(-1);
  if (!bad) return null;
  const rest = ordered.slice(ordered.indexOf(bad) + 1);
  const next = rest.findIndex((row) => row.depth === 0);
  const inside = rest.slice(0, next < 0 ? rest.length : next).filter((row) => row.error === bad.error);
  const deepest = inside.at(-1);
  const step = inside[0];
  return {
    where: !deepest || !step ? "before the first step" : step === deepest ? step.name : `${step.name}, ${deepest.name}`,
    error: bad.error!,
    recovered: tries.at(-1) !== bad,
  };
}

export const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
export const cost = (usd: number) => `$${usd.toFixed(4)}`;

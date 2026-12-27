import assert from "node:assert/strict";
import { test } from "node:test";
import { failure, rows, totals, type Span } from "../lib/trace.ts";

let clock = 0;
const span = (span_id: string, parent_span_id: string | null, more: Partial<Span> = {}): Span => ({
  span_id, parent_span_id, name: span_id, started_at: `2026-12-27T10:00:${String(clock++).padStart(2, "0")}Z`,
  ms: 100, cost_usd: null, error: null, attributes: {}, ...more,
});
const attempt = (id: string, more: Partial<Span> = {}) =>
  span(id, null, { attributes: { "gen_ai.operation.name": "invoke_agent" }, ...more });

test("a tool call shows under its step, and a span without its parent is not lost", () => {
  const spans = [attempt("try 1"), span("gather", "try 1"), span("tool", "gather"), span("orphan", "never stored")];
  assert.deepEqual(rows(spans.reverse()).map((row) => [row.name, row.depth]), [["try 1", 0], ["gather", 1], ["tool", 2], ["orphan", 0]]);
});

test("the totals count each try once and add up the cost", () => {
  const spans = [
    attempt("try 1"), span("chat", "try 1", { cost_usd: 0.001 }),
    attempt("try 2"), span("chat 2", "try 2", { cost_usd: 0.002 }),
  ];
  const { tries, ms, cost } = totals(spans);
  assert.deepEqual([tries, ms, cost.toFixed(3)], [2, 200, "0.003"]);
});

test("a failed run is explained by the call that failed, and a later good try is a recovery", () => {
  const error = "AuthenticationError: bad key";
  const spans = [
    attempt("try 1", { error }), span("gather", "try 1"), span("search", "gather", { error: "timeout" }),
    span("investigate", "try 1", { error }), span("chat haiku", "investigate", { error }),
  ];
  assert.deepEqual(failure(spans), { where: "investigate, chat haiku", error, recovered: false });
  assert.equal(failure([...spans, attempt("try 2")])!.recovered, true);
  assert.equal(failure([attempt("try 1", { error })])!.where, "before the first step");
});

test("a tool error that the agent handled is not a failed run", () => {
  assert.equal(failure([attempt("try 1"), span("tool", "try 1", { error: "timeout" })]), null);
});

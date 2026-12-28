import assert from "node:assert/strict";
import { test } from "node:test";
import { median, summarize, type MetricRow } from "../lib/metrics.ts";

const row = (more: Partial<MetricRow> = {}): MetricRow => ({
  id: 1, case_number: "00000001", status: "done", test_note: null, escalated_at: "2026-12-27T10:00:00Z",
  seconds_to_brief: 20, cost_usd: 0.004, waiting: 0, approved_as_is: 0, edited: 0, rejected: 0, ...more,
});

test("without runs every metric is empty, not zero", () => {
  for (const metric of Object.values(summarize([]))) assert.deepEqual(metric, { value: null, from: 0 });
});

test("a run without a stored cost does not pull the average down", () => {
  const { costPerCase, secondsToBrief } = summarize([row(), row({ cost_usd: null, seconds_to_brief: 40 })]);
  assert.deepEqual(costPerCase, { value: 0.004, from: 1 });
  assert.deepEqual(secondsToBrief, { value: 30, from: 2 });
});

test("decisions add up over the runs that have one, and an open run is not handled", () => {
  const result = summarize([
    row({ approved_as_is: 2 }), row({ approved_as_is: 1, edited: 1, status: "failed" }), row({ status: "waiting", waiting: 1 }),
  ]);
  assert.deepEqual(result.handled, { value: 1, from: 3 });
  assert.deepEqual([result.approvedAsIs, result.edited, result.rejected], [{ value: 3, from: 2 }, { value: 1, from: 2 }, { value: 0, from: 2 }]);
});

test("the median is not moved by one slow run", () => {
  assert.equal(median([21, 22, 600]), 22);
});

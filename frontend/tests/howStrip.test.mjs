import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveSteps } from "../src/ui/howStrip.js";

const ev = (type, fields = {}) => ({ type, ...fields });
const states = (steps) => Object.fromEntries(steps.map((s) => [s.id, s.state]));

test("steps light up in order as events arrive", () => {
  const events = [ev("question_started")];
  assert.deepEqual(Object.values(states(deriveSteps(events))), ["pending", "pending", "pending", "pending", "pending"]);
  events.push(ev("source_approved", { source: "A" }), ev("index_fetched", { source: "A" }), ev("section_selected", { source: "A", node: "s1" }));
  assert.deepEqual(states(deriveSteps(events)), { allow: "done", outlines: "done", sections: "active", hashes: "pending", quotes: "pending" });
  events.push(ev("hash_verified", { source: "A", node: "s1" }), ev("quote_checked", { status: "exact" }), ev("quote_checked", { status: "not_found" }),
    ev("answer_submitted"));
  const steps = deriveSteps(events, { sectionTotal: 28 });
  assert.ok(steps.every((s) => s.state === "done"));
  assert.equal(steps.find((s) => s.id === "sections").detail, "1 of 28");
  const quotes = steps.find((s) => s.id === "quotes");
  assert.deepEqual([quotes.detail, quotes.problem], ["1 of 2 quotes found", "1 not found"]);
});

test("only the last answer's quote checks count after a repair", () => {
  const steps = deriveSteps([ev("source_approved", { source: "A" }), ev("quote_checked", { status: "not_found" }), ev("answer_submitted"),
    ev("quote_checked", { status: "exact" }), ev("answer_submitted")]);
  assert.deepEqual([steps[4].detail, steps[4].problem], ["1 of 1 quote found", ""]);
});

test("failures are named, not only coloured", () => {
  assert.equal(states(deriveSteps([ev("source_denied", { source: "A" })])).allow, "failed");
  const hashes = deriveSteps([ev("source_approved", { source: "A" }), ev("index_fetched", { source: "A" }), ev("hash_failed", { source: "A", node: "s1" })])[3];
  assert.deepEqual([hashes.state, hashes.problem], ["failed", "1 failed"]);
});

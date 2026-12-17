import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveMapState, nodeStatus } from "../src/visualization/mapState.js";

const EVENTS = [
  { type: "question_started", question: "q" },
  { type: "source_approved", source: "S" },
  { type: "index_fetched", source: "S", top_level: ["s1", "s2"] },
  { type: "node_inspected", source: "S", node: "s2", children: ["s2.1", "s2.2"] },
  { type: "node_inspected", source: "S", node: "s2.2", children: [] },
  { type: "section_selected", source: "S", node: "s2.1" },
  { type: "hash_verified", source: "S", node: "s2.1" },
  { type: "ref_followed", source: "S", node: "s2.1", target_source: "C", target_node: "s5.2", ref: "r3" },
  { type: "hash_failed", source: "C", node: "s5.2" },
  { type: "answer_submitted", verified: 1, unverified: 0, conflicts: 0, cited: ["S:s2.1"] },
];

test("node states come only from events", () => {
  const state = deriveMapState(EVENTS);
  assert.equal(nodeStatus(state.nodes["S:s1"]), "listed");
  assert.equal(nodeStatus(state.nodes["S:s2"]), "inspected");
  assert.equal(nodeStatus(state.nodes["S:s2.2"]), "dead-end");
  assert.equal(nodeStatus(state.nodes["S:s2.1"]), "cited");
  assert.equal(nodeStatus(state.nodes["C:s5.2"]), "failed");
  assert.equal(nodeStatus(state.nodes["S:s9"]), "unseen");
  assert.deepEqual(state.edges, [{ from: "S:s2.1", to: "C:s5.2", ref: "r3" }]);
  assert.equal(state.sources.S.consent, "approved");
});

test("replay: a prefix of the events shows an earlier state", () => {
  const early = deriveMapState(EVENTS.slice(0, 6));
  assert.equal(nodeStatus(early.nodes["S:s2.1"]), "selected");
  assert.equal(early.edges.length, 0);
  assert.equal(early.answer, null);
});

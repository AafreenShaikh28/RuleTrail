import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveAuthority } from "../src/verification/authority.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../../publishers/${name}/dist/ruletrail/authority.json`, import.meta.url)));
const demo = { "brightwater-cottage-food": load("state"), "alder-county-food-code": load("county"), "fernhill-weekend-markets": load("city") };
const p = (publisher_id, section_id) => ({ publisher_id, section_id });

test("demo: state claims to override the county permit; county is silent → one-sided, unresolved", () => {
  const r = resolveAuthority(p("brightwater-cottage-food", "s1.3"), p("alder-county-food-code", "s5.2"), demo, "2026-12-17");
  assert.equal(r.outcome, "one_sided_claim");
  assert.equal(r.resolved, false);
  assert.equal(r.prevailing, null);
});

test("demo: market hours (county 4.3 vs city 4.1) have no declaration → unresolved", () => {
  const r = resolveAuthority(p("alder-county-food-code", "s4.3"), p("fernhill-weekend-markets", "s4.1"), demo, "2026-12-17");
  assert.equal(r.outcome, "no_declaration");
});

test("demo: city defers to county on food permits → resolved by self-deference", () => {
  const r = resolveAuthority(p("fernhill-weekend-markets", "s3.2"), p("alder-county-food-code", "s5.2"), demo, "2026-12-17");
  assert.equal(r.outcome, "self_deference");
  assert.equal(r.prevailing.publisher_id, "alder-county-food-code");
});

test("mutual declaration resolves; order of arguments does not matter", () => {
  const auth = { A: { relations: [{ type: "overrides", target_publisher: "B", topic: "t" }] },
                 B: { relations: [{ type: "defers_to", target_publisher: "A", topic: "t" }] } };
  for (const [x, y] of [[p("A", "s1"), p("B", "s2")], [p("B", "s2"), p("A", "s1")]]) {
    const r = resolveAuthority(x, y, auth, "2026-01-01");
    assert.equal(r.outcome, "mutual_declaration");
    assert.equal(r.prevailing.publisher_id, "A");
  }
});

test("contradicting claims are never resolved", () => {
  const auth = { A: { relations: [{ type: "overrides", target_publisher: "B", topic: "t" }] },
                 B: { relations: [{ type: "overrides", target_publisher: "A", topic: "t" }] } };
  assert.equal(resolveAuthority(p("A", "s1"), p("B", "s2"), auth).resolved, false);
});

test("a relation not yet effective is ignored", () => {
  const auth = { A: { relations: [{ type: "defers_to", target_publisher: "B", topic: "t", effective_from: "2027-01-01" }] }, B: {} };
  assert.equal(resolveAuthority(p("A", "s1"), p("B", "s2"), auth, "2026-12-17").outcome, "no_declaration");
});

test("scope_sections limit a relation to the named sections", () => {
  const auth = { A: { relations: [{ type: "defers_to", target_publisher: "B", topic: "t", scope_sections: ["s9"] }] }, B: {} };
  assert.equal(resolveAuthority(p("A", "s1"), p("B", "s2"), auth).outcome, "no_declaration");
});

test("jurisdiction level alone never decides", () => {
  const r = resolveAuthority(p("state", "s1"), p("city", "s1"), { state: { relations: [] }, city: { relations: [] } });
  assert.equal(r.resolved, false);
});

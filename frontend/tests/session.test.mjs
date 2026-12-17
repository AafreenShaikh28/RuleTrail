import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ConsentStore } from "../src/consent/consentStore.js";
import { ConsentRequiredError } from "../src/networking/guardedFetch.js";
import { EventLog } from "../src/events/eventLog.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

const STATE = "brightwater-cottage-food", COUNTY = "alder-county-food-code";

function setup({ approve = [STATE], overrides } = {}) {
  const consent = new ConsentStore();
  for (const id of approve) consent.record(new URL(DEMO_SOURCES.find((s) => s.id === id).base_url).origin, "approved", "test");
  const events = new EventLog();
  const fetcher = demoFetch(overrides);
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent, events, fetchImpl: fetcher.impl });
  session.startQuestion("Can I sell bread at a weekend market?");
  return { session, events, fetcher, consent };
}
const types = (events) => events.events.map((e) => e.type);

test("an unapproved source's index is never fetched", async () => {
  const { session, fetcher } = setup({ approve: [] });
  await assert.rejects(session.fetchIndex(STATE), ConsentRequiredError);
  assert.equal(fetcher.calls.length, 0);
});

test("index fetch loads and validates the tree; list_children walks one branch", async () => {
  const { session, events } = setup();
  const summary = await session.fetchIndex(STATE);
  assert.match(summary.document, /\(synthetic\)$/);
  assert.deepEqual(summary.sections.map((n) => n.id), ["preamble", "s1", "s2", "s3", "s4", "s5", "s6", "s7"]);
  // The outline names subsections too, without pages or hashes, so a scout can plan from it.
  assert.deepEqual(summary.sections.find((n) => n.id === "s4").subsections.map((c) => c.id), ["s4.1", "s4.2", "s4.3", "s4.4"]);
  assert.doesNotMatch(JSON.stringify(summary), /"pages"|"hash"/);
  const sales = session.listChildren(STATE, "s4");
  assert.deepEqual(sales.children.map((c) => c.id), ["s4.1", "s4.2", "s4.3", "s4.4"]);
  assert.equal(session.listChildren(STATE, "s4.3").dead_end, true);
  assert.equal(session.listChildren(STATE, "s99").ok, false);
  assert.ok(types(events).includes("index_fetched"));
});

test("ensureQuestion reuses the question the consent dialog started, and restarts after an answer", () => {
  const { session } = setup();
  const first = session.question;
  assert.equal(session.ensureQuestion(first.text), first);
  first.submissions = 1;
  assert.notEqual(session.ensureQuestion(first.text).id, first.id);
  assert.notEqual(session.ensureQuestion("A different question").text, first.text);
});

test("read_sections fetches only the selected section files and verifies their hashes", async () => {
  const { session, fetcher, events } = setup();
  await session.fetchIndex(STATE);
  fetcher.calls.length = 0;
  const result = await session.readSections([{ source: STATE, section_id: "s3.1" }]);
  assert.equal(result.sections[0].ok, true);
  assert.match(result.sections[0].text, /breads, rolls and bagels/);
  assert.deepEqual(fetcher.calls, ["https://state.test/ruletrail/sections/s3.1.json"]);
  assert.ok(types(events).includes("hash_verified"));
});

test("a tampered section is withheld and recorded as hash_failed", async () => {
  const original = JSON.parse(readFileSync(new URL("../../publishers/state/dist/ruletrail/sections/s4.2.json", import.meta.url)));
  const { session, events } = setup({ overrides: { "https://state.test/ruletrail/sections/s4.2.json": { ...original, text: original.text.replace("50,000", "500,000") } } });
  await session.fetchIndex(STATE);
  const result = await session.readSections([{ source: STATE, section_id: "s4.2" }]);
  assert.equal(result.sections[0].ok, false);
  assert.equal(result.sections[0].text, undefined);
  assert.ok(types(events).includes("hash_failed"));
  assert.equal(session.verifyQuotes([{ source: STATE, section_id: "s4.2", quote: "may not exceed $500,000 in a calendar year" }])[0].status, "section_not_read");
});

test("invented section ids are refused without a fetch", async () => {
  const { session, fetcher } = setup();
  await session.fetchIndex(STATE);
  fetcher.calls.length = 0;
  const result = await session.readSections([{ source: STATE, section_id: "s4.9" }, { source: STATE, section_id: "../agent-manifest" }]);
  assert.deepEqual(result.sections.map((s) => s.ok), [false, false]);
  assert.equal(fetcher.calls.length, 0);
});

test("the read budget is enforced", async () => {
  const { session, events } = setup();
  await session.fetchIndex(STATE);
  session.setBudget(2);
  const result = await session.readSections(["s1.1", "s1.2", "s1.3"].map((id) => ({ source: STATE, section_id: id })));
  assert.deepEqual(result.sections.map((s) => s.ok), [true, true, false]);
  assert.match(result.sections[2].reason, /budget/);
  assert.ok(types(events).includes("budget_exhausted"));
});

test("internal reference is followed; external one asks for consent first", async () => {
  const { session, consent, fetcher } = setup();
  await session.fetchIndex(STATE);
  const read = await session.readSections([{ source: STATE, section_id: "s4.3" }]);
  const refs = read.sections[0].references;
  const internal = refs.find((r) => r.kind === "internal");
  const external = refs.find((r) => r.kind === "external");
  assert.equal((await session.followRef(STATE, internal.ref_id)).sections[0].section_id, "s1.3");
  const blocked = await session.followRef(STATE, external.ref_id);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.needs_consent.source, COUNTY);
  assert.equal(fetcher.calls.some((u) => u.startsWith("https://county.test")), false);
  consent.record("https://county.test", "approved", "test");
  const followed = await session.followRef(STATE, external.ref_id);
  assert.equal(followed.sections[0].source, COUNTY);
  assert.equal(followed.sections[0].section_id, "s3.1");
});

test("quotes verify only against sections read in this session", async () => {
  const { session } = setup();
  await session.fetchIndex(STATE);
  await session.readSections([{ source: STATE, section_id: "s4.3" }]);
  const [good, paraphrase, unread] = session.verifyQuotes([
    { source: STATE, section_id: "s4.3", quote: "may make direct sales at farmers markets, weekend markets, temporary events" },
    { source: STATE, section_id: "s4.3", quote: "can sell at any weekend market without restriction" },
    { source: STATE, section_id: "s5.1", quote: "Made in a Home Kitchen That Is Not Inspected" },
  ]);
  assert.equal(good.status, "normalized"); // the PDF text wraps after "temporary"
  assert.equal(paraphrase.status, "not_found");
  assert.equal(unread.status, "section_not_read");
});

test("malformed publisher data is rejected with a reason", async () => {
  const deep = { format: "ruletrail-tree/1", nodes: [] };
  let node = { id: "s1", title: "t", summary: "s", pages: null, hash: "a".repeat(64), children: [] };
  deep.nodes.push(node);
  for (let i = 0; i < 20; i += 1) { const child = { ...node, id: `x${i}`, children: [] }; node.children.push(child); node = child; }
  for (const [url, body, pattern] of [
    ["https://state.test/ruletrail/tree.json", deep, /deeper than/],
    ["https://state.test/ruletrail/tree.json", "{oops", /malformed JSON/],
    ["https://state.test/ruletrail/publisher.json", { format: "ruletrail-bundle/1", publisher: { id: "someone-else" } }, /does not match/],
  ]) {
    const { session, events } = setup({ overrides: { [url]: body } });
    await assert.rejects(session.fetchIndex(STATE), pattern);
    assert.ok(types(events).includes("index_failed"));
  }
});

test("unresolved references are reported, never followed", async () => {
  const refsUrl = "https://state.test/ruletrail/refs.json";
  const refs = JSON.parse(readFileSync(new URL("../../publishers/state/dist/ruletrail/refs.json", import.meta.url)));
  refs.refs[0] = { ...refs.refs[0], status: "unresolved", reason: "target_not_found" };
  const { session } = setup({ overrides: { [refsUrl]: refs } });
  await session.fetchIndex(STATE);
  const result = await session.followRef(STATE, refs.refs[0].id);
  assert.equal(result.ok, false);
  assert.match(result.reason, /unresolved/);
});

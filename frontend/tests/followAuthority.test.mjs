import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentStore } from "../src/consent/consentStore.js";
import { EventLog } from "../src/events/eventLog.js";
import { AnswerStore } from "../src/app/answerStore.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { createRuletrailActions } from "../src/actions/ruletrailActions.js";
import { declaredCounterparts, runFast } from "../src/fast/pipeline.js";
import { describeEvent } from "../src/ui/timeline.js";
import { validateData } from "../../vendor/agentify-website/runtime/actions.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

const STATE = "brightwater-cottage-food", COUNTY = "alder-county-food-code", CITY = "fernhill-weekend-markets";
const at = (source, section_id) => ({ source, section_id });
const BREAD = [at(STATE, "s3.1"), at(STATE, "s4.3"), at(STATE, "s1.3"), at(CITY, "s5.1"), at(COUNTY, "s3.1")];
const DRAFT = { status: "partial", summary: "In this fictional jurisdiction, bread may be sold.", claims: [], conflicts: [], gaps: [] };

async function fast({ picks = BREAD, approve = [STATE, COUNTY, CITY], budget } = {}) {
  const events = new EventLog();
  const answers = new AnswerStore();
  const fetcher = demoFetch();
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events, fetchImpl: fetcher.impl });
  const replies = [{ sections: picks }, DRAFT];
  await runFast({ question: "Can I sell home-baked bread at a weekend market in Fernhill?", sources: DEMO_SOURCES, session, events, answers,
    client: { chatJson: async () => replies.shift() }, validate: validateData, budget,
    askConsent: async (args) => ({ approved: approve, denied: args.sources.filter((id) => !approve.includes(id)) }) });
  const of = (type) => events.events.filter((e) => e.type === type);
  const fetched = fetcher.calls.filter((u) => u.includes("/sections/"));
  return { events, session, fetcher, fetched, of, answer: answers.latest() };
}
const fetchedUrl = (source, id) => `https://${source === STATE ? "state" : source === COUNTY ? "county" : "city"}.test/ruletrail/sections/${id}.json`;

test("the bread read set also reads county s5.2, so the declared s1.3 / s5.2 pair is offered", async () => {
  const { of, fetched, session, events } = await fast();
  assert.ok(fetched.includes(fetchedUrl(COUNTY, "s5.2")));
  const followed = of("authority_followed").find((e) => e.source === COUNTY && e.node === "s5.2");
  assert.deepEqual([followed.declared_by, followed.topic], [STATE, "Permits for direct sales by registered cottage food operations"]);
  assert.equal(of("section_selected").find((e) => e.source === COUNTY && e.node === "s5.2").reason, "authority declaration");
  const [{ pairs }] = of("conflict_candidates");
  assert.ok(pairs.some((p) => [...p].sort().join("|") === `${COUNTY}:s5.2|${STATE}:s1.3`));
  assert.ok(events.events.indexOf(followed) < events.events.findIndex((e) => e.type === "conflict_candidates"));
  const label = describeEvent(followed, { source: (id) => id, node: (s, n) => `${s} ${n}` });
  assert.match(label, /^Authority declaration by brightwater-cottage-food .*also reading alder-county-food-code s5\.2$/);
  // Budget: one unit per section fetched, each fetched once.
  assert.equal(session.budget.used, of("section_selected").length);
  assert.equal(session.budget.used, fetched.length);
  assert.equal(new Set(fetched).size, fetched.length);
  assert.ok(session.budget.used <= session.budget.limit);
});

test("references of a section read for a declaration are not followed", async () => {
  const { fetched, session, of } = await fast();
  // County s5.2 refers to county s1.3, which nothing else here names.
  assert.ok(session.evidenceRecord(COUNTY, "s5.2").refs_out.some((r) => r.target_section === "s1.3"));
  assert.ok(!fetched.includes(fetchedUrl(COUNTY, "s1.3")));
  assert.ok(!of("ref_followed").some((e) => e.source === COUNTY && e.node === "s5.2"));
});

test("a denied county is not fetched and becomes a gap", async () => {
  const { fetcher, answer, of } = await fast({ approve: [STATE, CITY] });
  assert.ok(!fetcher.calls.some((u) => u.startsWith("https://county.test/")));
  assert.equal(of("authority_followed").filter((e) => e.source === COUNTY).length, 0);
  assert.ok(answer.gaps.some((g) => g === "Brightwater Cottage Food Rules declares a relation with Alder County Food Code §5.2, which you did not allow RuleTrail to read."), answer.gaps.join("\n"));
});

test("a full budget means no fetch and a gap", async () => {
  const { fetched, answer, session, of } = await fast({ budget: BREAD.length });
  assert.equal(session.budget.used, BREAD.length);
  assert.equal(fetched.length, BREAD.length);
  assert.equal(of("authority_followed").length, 0);
  assert.ok(answer.gaps.some((g) => /Alder County Food Code §5\.2.*section budget was used up/.test(g)), answer.gaps.join("\n"));
});

test("only relations in force that name sections on both sides are followed, from either side", async () => {
  const relation = { type: "overrides", target_publisher: COUNTY, scope_sections: ["s1.3"], target_sections: ["s5.2"], effective_from: "2026-01-01" };
  const run = (read, r = relation, asOf = "2026-12-19") => declaredCounterparts(read, { [STATE]: { relations: [r] } }, asOf)
    .map((m) => `${m.source}:${m.section_id}`);
  assert.deepEqual(run([at(STATE, "s1.3")]), [`${COUNTY}:s5.2`]);
  assert.deepEqual(run([at(COUNTY, "s5.2")]), [`${STATE}:s1.3`]);
  assert.deepEqual(run([at(STATE, "s1.3"), at(COUNTY, "s5.2")]), []);
  assert.deepEqual(run([at(STATE, "s1.3")], relation, "2025-12-31"), []);
  assert.deepEqual(run([at(STATE, "s1.3")], { ...relation, target_sections: undefined }), []);
  assert.deepEqual(run([at(STATE, "s1.3")], { ...relation, scope_sections: [] }), []);
});

test("Agent mode reads only what it is asked for", async () => {
  const events = new EventLog();
  const fetcher = demoFetch();
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events, fetchImpl: fetcher.impl });
  for (const { id } of DEMO_SOURCES) {
    session.consent.record(session.originOf(id), "approved", "test");
    await session.fetchIndex(id);
  }
  const read = createRuletrailActions({ session, broker: { decision: () => null }, answers: new AnswerStore(), events })
    .find((a) => /read_sections/.test(a.name));
  await read.execute({ sections: [at(STATE, "s1.3")] });
  assert.equal(fetcher.calls.filter((u) => u.includes("/sections/")).length, 1);
  assert.ok(!events.events.some((e) => e.type === "authority_followed"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentStore } from "../src/consent/consentStore.js";
import { ConsentBroker } from "../src/consent/consentBroker.js";
import { EventLog } from "../src/events/eventLog.js";
import { AnswerStore } from "../src/app/answerStore.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { createRuletrailActions } from "../src/actions/ruletrailActions.js";
import { checkSchema, validateData } from "../../vendor/agentify-website/runtime/actions.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

const STATE = "brightwater-cottage-food", COUNTY = "alder-county-food-code";

function setup() {
  const events = new EventLog();
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events, fetchImpl: demoFetch().impl });
  const broker = new ConsentBroker();
  const answers = new AnswerStore();
  const actions = Object.fromEntries(createRuletrailActions({ session, broker, answers, events }).map((a) => [a.name, a]));
  const run = (name, args) => { validateData(actions[name].inputSchema, args); return actions[name].execute(args); };
  return { session, broker, answers, actions, run, events };
}

test("every action schema is accepted by the reference runtime's validator", () => {
  const { actions } = setup();
  for (const action of Object.values(actions)) checkSchema(action.inputSchema);
  assert.equal(actions.request_source_access.effect, "irreversible");
  assert.deepEqual(Object.values(actions).filter((a) => a.effect === "irreversible").map((a) => a.name), ["request_source_access"]);
});

test("request_source_access without a dialog decision allows nothing (fail closed)", async () => {
  const { run, session } = setup();
  const result = await run("request_source_access", { sources: [STATE], reason: "To read the state rules." });
  assert.equal(result.ok, false);
  assert.equal(session.consent.status("https://state.test"), "undecided");
});

test("the visitor's per-origin choice is applied exactly", async () => {
  const { run, broker, session } = setup();
  const args = { sources: [STATE, COUNTY], reason: "To compare state and county rules.", section_budget: 5 };
  broker.decide(args, [STATE], [COUNTY]);
  const result = await run("request_source_access", args);
  assert.deepEqual([result.allowed, result.denied, result.section_budget], [[STATE], [COUNTY], 5]);
  assert.equal(session.consent.status("https://county.test"), "denied");
  // The allowed index was loaded during consent; the denied one was never fetched.
  assert.deepEqual([...session.indexes.keys()], [STATE]);
  const { indexes: [allowed, denied] } = await run("fetch_index", { sources: [STATE, COUNTY] });
  assert.equal(allowed.ok, true);
  assert.equal(denied.ok, false);
  assert.ok(denied.needs_consent);
});

test("the first access request starts the question; a follow-up request does not restart it", async () => {
  const { run, broker, session, events } = setup();
  const first = { question: "Can I sell bread at a weekend market?", sources: [STATE], reason: "To read the state rules." };
  broker.decide(first, [STATE], []);
  await run("request_source_access", first);
  const id = session.question.id;
  const more = { sources: [COUNTY], reason: "A state section refers to the county code." };
  broker.decide(more, [COUNTY], []);
  await run("request_source_access", more);
  assert.equal(session.question.id, id);
  assert.equal(events.events.filter((e) => e.type === "question_started").length, 1);
});

test("a decision made for different arguments is not reused", async () => {
  const { run, broker } = setup();
  broker.decide({ sources: [STATE], reason: "first reason here" }, [STATE], []);
  const result = await run("request_source_access", { sources: [STATE, COUNTY], reason: "a different request" });
  assert.equal(result.ok, false);
});

test("bad arguments are refused by the runtime validator before execute", () => {
  const { run } = setup();
  assert.throws(() => run("read_sections", { sections: [{ source: STATE, section_id: "s1", extra: 1 }] }), /Unexpected/);
  assert.throws(() => run("submit_answer", { status: "answered", summary: "A summary here.", conflicts: [], gaps: [],
    claims: [{ text: "A claim.", citations: [{ source: STATE, section_id: "s1", quote: "short" }] }] }));
});

test("full single-source flow: submit_answer re-verifies quotes and authority in code", async () => {
  const { run, broker, answers } = setup();
  const access = { question: "Can I sell bread at a weekend market?", sources: [STATE, COUNTY], reason: "To check state and county rules." };
  broker.decide(access, [STATE, COUNTY], []);
  await run("request_source_access", access);
  await run("read_sections", { sections: [{ source: STATE, section_id: "s3.1" }, { source: STATE, section_id: "s1.3" }, { source: COUNTY, section_id: "s5.2" }] });
  const reply = await run("submit_answer", {
    status: "answered", summary: "Bread is a cottage food; county and state disagree on the event permit.",
    claims: [
      { text: "Bread may be sold.", citations: [{ source: STATE, section_id: "s3.1", quote: "A cottage food operation may sell breads, rolls and bagels" }] },
      { text: "A made-up claim.", citations: [{ source: STATE, section_id: "s3.1", quote: "bread may be sold anywhere without registration" }] },
    ],
    conflicts: [{ topic: "Event permit", a: { source: STATE, section_id: "s1.3", quote: "does not apply to that operation" },
      b: { source: COUNTY, section_id: "s5.2", quote: "including a cottage food operation, shall hold a Temporary Event Food Permit" } }],
    gaps: ["Sales tax is not covered by these sources."],
  });
  assert.equal(reply.verified_claims, 1);
  assert.deepEqual(reply.failed_quotes, [{ claim: "A made-up claim.", source: STATE, section_id: "s3.1", status: "not_found" }]);
  assert.match(reply.next, /Submit once more/);
  const answer = answers.latest();
  assert.equal(answer.claims[0].verified, true);
  assert.equal(answer.claims[1].verified, false);
  assert.deepEqual(answer.claims[0].citations[0].pages, [1, 2]); // s3.1 starts on page 1 and ends on page 2
  assert.equal(answer.conflicts[0].authority.outcome, "one_sided_claim");
  assert.equal(answer.conflicts[0].a.verified && answer.conflicts[0].b.verified, true);

  // One revision is allowed and replaces the shown answer; a third submission is refused.
  const revised = { status: "answered", summary: "Bread is a cottage food under the state rules.", conflicts: [], gaps: [],
    claims: [{ text: "Bread may be sold.", citations: [{ source: STATE, section_id: "s3.1", quote: "A cottage food operation may sell breads, rolls and bagels" }] }] };
  const second = await run("submit_answer", revised);
  assert.deepEqual([second.ok, second.failed_quotes.length, answers.answers.length], [true, 0, 2]);
  assert.equal((await run("submit_answer", revised)).ok, false);
  assert.equal(answers.answers.length, 2);
});

test("actions given made-up values (as the conformance check does) return errors, not crashes", async () => {
  const { run } = setup();
  for (const [name, args] of [["list_children", { source: "nope-source", node_id: "s1" }], ["list_children", { source: "xxx", node_id: "root" }],
    ["follow_ref", { source: "xxx", ref_id: "r1" }]]) {
    const result = await run(name, args);
    assert.equal(result.ok, false, name);
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentStore } from "../src/consent/consentStore.js";
import { EventLog } from "../src/events/eventLog.js";
import { AnswerStore } from "../src/app/answerStore.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { MAX_PICKS, validPicks } from "../src/fast/picks.js";
import { cleanDraft, clipSummary, runFast } from "../src/fast/pipeline.js";
import { writeMessages } from "../src/fast/prompts.js";
import { describeEvent } from "../src/ui/timeline.js";
import { validateData } from "../../vendor/agentify-website/runtime/actions.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

const STATE = "brightwater-cottage-food", COUNTY = "alder-county-food-code", CITY = "fernhill-weekend-markets";
const ALL = [STATE, COUNTY, CITY];

async function loaded(allowed = ALL) {
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events: new EventLog(), fetchImpl: demoFetch().impl });
  for (const id of allowed) {
    session.consent.record(session.originOf(id), "approved", "test");
    await session.fetchIndex(id);
  }
  const pick = (...sections) => {
    const { picks, rejected } = validPicks({ sections }, session, allowed);
    return { ids: picks.map((p) => `${p.source}:${p.section_id}`), rejected };
  };
  return { session, pick };
}

test("each near-miss form is read as the section it names", async () => {
  const { pick } = await loaded();
  const accepted = [
    [{ source: STATE, section_id: "s1.3" }, "exact"],
    [{ source: ` ${STATE} `, section_id: " s1.3\n" }, "spaces"],
    [{ source: STATE, section_id: "§1.3" }, "§"],
    [{ source: STATE, section_id: "§ s1.3" }, "§ and s"],
    [{ source: STATE, section_id: "Section 1.3" }, "Section"],
    [{ source: STATE, section_id: "section s1.3" }, "section, lower case"],
    [{ source: STATE, section_id: "1.3" }, "no s"],
    [{ source: STATE, section_id: `${STATE}:s1.3` }, "colon in section_id"],
    [{ source: STATE, section_id: `${STATE} s1.3` }, "space in section_id"],
    [{ source: STATE, section_id: `${STATE}/s1.3` }, "slash in section_id"],
    [{ section_id: `${STATE}:s1.3` }, "colon, no source"],
    [{ section_id: "state §1.3" }, "level and § together"],
    [{ source: `${STATE}:s1.3` }, "colon in source, no section_id"],
    [{ source: `${STATE} s1.3`, section_id: "s1.3" }, "both in source"],
    [{ source: `${STATE}/s1.3`, section_id: "" }, "slash in source"],
    [{ source: "BRIGHTWATER cottage food rules", section_id: "s1.3" }, "label, any case"],
    [{ source: "State", section_id: "s1.3" }, "level, any case"],
  ];
  for (const [entry, form] of accepted) assert.deepEqual(pick(entry), { ids: [`${STATE}:s1.3`], rejected: [] }, form);
  assert.deepEqual(pick({ source: "county", section_id: "5.2" }, { source: "City", section_id: "Section 3.2" }).ids, [`${COUNTY}:s5.2`, `${CITY}:s3.2`]);
  assert.deepEqual(pick({ source: STATE, section_id: "preamble" }).ids, [`${STATE}:preamble`]);
});

test("a missing source is filled in only when one allowed source has the section", async () => {
  const { pick } = await loaded();
  assert.deepEqual(pick({ section_id: "s7.1" }).ids, [`${STATE}:s7.1`]); // only the state has it
  assert.deepEqual(pick({ source: "", section_id: "7.1" }).ids, [`${STATE}:s7.1`]);
  assert.deepEqual(pick({ section_id: "s1.3" }).ids, [], "three sources have it");
});

test("ids that do not exist, unknown sources and contradictions are rejected", async () => {
  const { pick } = await loaded();
  for (const entry of [{ source: STATE, section_id: "s99" }, { source: STATE, section_id: "§9.9" }, { source: "nope", section_id: "s7.1" },
    { source: "nope", section_id: "s1.3" }, { section_id: "nope:s7.1" }, { source: STATE, section_id: `${COUNTY}:s1.3` },
    { source: `${STATE}:s1.3`, section_id: "s3.1" }, { source: STATE }, { source: STATE, section_id: "" }, { source: STATE, section_id: 1.3 }, {}, null, "s1.3", 7]) {
    const { ids, rejected } = pick(entry);
    assert.deepEqual([ids, rejected.length], [[], 1], JSON.stringify(entry));
  }
  for (const reply of [null, {}, { sections: "s1.3" }]) assert.deepEqual(validPicks(reply, (await loaded([STATE])).session, [STATE]), { picks: [], rejected: [] });
});

test("a denied source is never picked, nor replaced by an allowed one", async () => {
  const { pick } = await loaded([STATE, CITY]);
  // The state also has an s5.2 and an s5.4.
  for (const entry of [{ source: COUNTY, section_id: "s5.2" }, { source: "county", section_id: "5.2" }, { section_id: `${COUNTY}:s5.4` }, { source: "Alder County Food Code", section_id: "s5.4" }]) {
    assert.deepEqual(pick(entry).ids, [], JSON.stringify(entry));
  }
});

test("a level or label shared by two sources is ambiguous", async () => {
  const { session } = await loaded();
  session.sources = new Map([...session.sources].map(([id, s]) => [id, { ...s, level: "state" }]));
  assert.equal(validPicks({ sections: [{ source: "state", section_id: "s1.3" }] }, session, ALL).picks.length, 0);
});

test("the same section in two forms counts once, and the limit holds", async () => {
  const { pick, session } = await loaded();
  assert.deepEqual(pick({ source: STATE, section_id: "s1.3" }, { source: "state", section_id: "§1.3" }), { ids: [`${STATE}:s1.3`], rejected: [] });
  const everything = [...session.indexes.get(STATE).nodes.keys()].map((section_id) => ({ source: STATE, section_id }));
  assert.equal(pick(...everything).ids.length, MAX_PICKS);
});

test("rejected entries are kept short", async () => {
  const { pick } = await loaded();
  const { rejected } = pick(...Array.from({ length: 8 }, () => ({ source: "x".repeat(90), section_id: "y".repeat(90), reason: "not kept" })));
  assert.equal(rejected.length, 5);
  assert.deepEqual(rejected[0], { source: "x".repeat(40), section_id: "y".repeat(40) });
});

// Fast mode with the given pick reply; returns its sections_picked event.
async function pickedEvent(sections) {
  const events = new EventLog();
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events, fetchImpl: demoFetch().impl });
  const replies = [{ sections }, { status: "partial", summary: "A summary that is long enough.", claims: [], conflicts: [], gaps: [] }];
  const outcome = await runFast({ question: "Can I sell bread at a weekend market?", sources: DEMO_SOURCES, session, events, answers: new AnswerStore(),
    client: { chatJson: async () => replies.shift() }, validate: validateData, askConsent: async (args) => ({ approved: args.sources, denied: [] }) });
  return { outcome, event: events.events.find((e) => e.type === "sections_picked") };
}

test("near misses avoid the BM25 fallback; only unusable picks cause it, and the trail shows them", async () => {
  const near = await pickedEvent([{ source: "state", section_id: "§3.1" }, { source: STATE, section_id: "s99" }]);
  assert.deepEqual([near.event.method, near.event.count, near.outcome.stats.fallback], ["model", 1, false]);
  assert.deepEqual(near.event.rejected, [{ source: STATE, section_id: "s99" }]);
  const none = await pickedEvent([{ source: "nope", section_id: "s99" }]);
  assert.deepEqual([none.event.method, none.outcome.stats.fallback], ["bm25", true]);
  assert.deepEqual(none.event.rejected, [{ source: "nope", section_id: "s99" }]);
  assert.match(describeEvent(none.event), /^Keyword ranking .*Not recognised: nope s99$/);
  const clean = await pickedEvent([{ source: STATE, section_id: "s3.1" }]);
  assert.equal("rejected" in clean.event, false);
  assert.equal(describeEvent(clean.event), "The model picked 1 sections");
});

test("a long summary ends at a sentence, or at a word with an ellipsis", () => {
  const summary = (value) => cleanDraft({ summary: value }).summary;
  const sentence = "Bread may be sold, but Section 5.2 of the county code asks for a permit. ";
  const long = summary(sentence.repeat(20));
  assert.ok(long.length <= 800 && long.length > 700);
  assert.equal(long, sentence.repeat(10).trim());
  for (const end of ["?", "!", '."']) assert.ok(clipSummary(`${"a".repeat(20)}${end} ${"word ".repeat(200)}`).endsWith(`a${end}`), end);

  const words = "permit ".repeat(200).trim();
  const cut = summary(words);
  assert.ok(cut.length <= 800 && /^(permit )+permit…$/.test(cut), cut.slice(-20));
  // The dot in "5.2" is not a sentence end, and "Yes." alone is too short for the schema.
  assert.ok(clipSummary(`Yes. Section 5.2 ${words}`).endsWith("permit…"));
  // A word that ends exactly at the limit still leaves room for the ellipsis.
  for (let n = 795; n <= 805; n += 1) {
    const out = clipSummary(`${"b".repeat(n - 4)} ccc ddd eee`);
    assert.ok(out.length <= 800 && /( ccc| ddd|b)…$/.test(out), `${n}: ${out.slice(-10)}`);
  }
  assert.equal(clipSummary("x".repeat(900)).length, 800);

  assert.equal(summary("  A short summary, no full stop "), "A short summary, no full stop");
  const exact = `${"z".repeat(799)}.`;
  assert.equal(summary(exact), exact);
  assert.equal(summary(undefined), "");
});

test("the prompt asks for a short summary with the answer first", () => {
  const [system] = writeMessages("Q?", []);
  assert.match(system.content, /at most 3 sentences and 450 characters\. Give the direct answer first, mention any unresolved conflict/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ConsentStore } from "../src/consent/consentStore.js";
import { EventLog } from "../src/events/eventLog.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { parseRecording } from "../src/replay/recording.js";
import { reverifyRecording } from "../src/replay/reverify.js";
import { answerToMarkdown } from "../src/ui/exportAnswer.js";
import { disputesOf } from "../src/verification/disputed.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

const side = (source, section_id, verified = true) => ({ source, section_id, verified });
const claim = (...citations) => ({ citations });
const conflict = (over = {}) => ({ topic: "Permits", a: side("state", "s1.3"), b: side("county", "s5.2"), authority: { resolved: false }, ...over });

test("a claim citing either side of an unresolved conflict is disputed; others are not", () => {
  assert.equal(disputesOf(claim(side("county", "s5.2")), [conflict()]).length, 1);
  assert.equal(disputesOf(claim(side("city", "s1"), side("state", "s1.3")), [conflict()]).length, 1);
  assert.equal(disputesOf(claim(side("state", "s5.2")), [conflict()]).length, 0, "same number, other publisher");
  assert.equal(disputesOf(claim(side("county", "s5.2")), []).length, 0);
});

test("a resolved conflict, or one with a quote that failed, disputes nothing", () => {
  const cites = claim(side("county", "s5.2"));
  assert.equal(disputesOf(cites, [conflict({ authority: { resolved: true } })]).length, 0);
  assert.equal(disputesOf(cites, [conflict({ a: side("state", "s1.3", false) })]).length, 0);
});

test("the shipped bread recording: its conflict, its disputed claims, and every quote still found", async () => {
  const { answer } = parseRecording(fs.readFileSync(new URL("../web/recordings/bread-market.json", import.meta.url), "utf8"));
  assert.equal(answer.conflicts.length, 1);
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events: new EventLog(), fetchImpl: demoFetch().impl });
  const result = await reverifyRecording({ answer, session, events: session.events, sources: DEMO_SOURCES,
    askConsent: async (args) => ({ approved: args.sources, denied: [] }) });
  const marks = [...result.claims.flatMap((c) => c.citations), ...result.conflicts.flatMap((c) => [c.a, c.b])].map((c) => c.reverify);
  assert.deepEqual([...new Set(marks)], ["now"]);
  const disputed = result.claims.filter((c) => disputesOf(c, result.conflicts).length);
  assert.deepEqual(disputed.map((c) => c.citations[0].section_id), ["s5.2", "s1.3"]);
  const markdown = answerToMarkdown(answer, DEMO_SOURCES);
  assert.equal(markdown.match(/\(Disputed: see conflict "Permits for direct sales/g).length, 2);
});

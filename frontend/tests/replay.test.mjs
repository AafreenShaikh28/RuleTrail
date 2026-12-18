import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ConsentStore } from "../src/consent/consentStore.js";
import { EventLog } from "../src/events/eventLog.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { answerToJSON } from "../src/ui/exportAnswer.js";
import { deriveSteps } from "../src/ui/howStrip.js";
import { canSaveAsRecording, parseRecording, recordingInfo, recordingLabel, replayChoices, replayEvents, withRecording } from "../src/replay/recording.js";
import { reverifyRecording } from "../src/replay/reverify.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

// The browser test's fixture: a scripted (not real) run with one quote altered on purpose.
const FIXTURE = new URL("../../scripts/e2e/fixtures/TEST_FIXTURE_recording.json", import.meta.url);
const fixture = () => JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const marks = (answer) => [...answer.claims.flatMap((c) => c.citations), ...answer.conflicts.flatMap((c) => [c.a, c.b])].map((c) => c.reverify);

function reverify(answer, decide) {
  const events = new EventLog();
  const fetcher = demoFetch();
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events, fetchImpl: fetcher.impl });
  const asked = [];
  const promise = reverifyRecording({ answer, session, events, sources: DEMO_SOURCES,
    askConsent: async (args) => { asked.push(args); return decide(args); } });
  return promise.then((result) => ({ result, events, fetcher, asked }));
}

test("a recording loads, and its events replay into the trail and the strip", () => {
  const { answer, events: recorded, recording } = parseRecording(fixture());
  assert.equal(recording.mode, "fast");
  assert.match(recordingLabel(recording), /^Recorded run · TEST FIXTURE: scripted test router, not a model · \d{4}-\d{2}-\d{2} · not generated now$/);
  assert.equal(answer.claims.length, 9);
  const log = new EventLog();
  replayEvents(log, recorded);
  assert.equal(log.events.length, recorded.length);
  assert.ok(log.events.every((e, i) => e.recorded === true && e.seq === i + 1 && e.type === recorded[i].type));
  const steps = deriveSteps(log.currentQuestion(), { sectionTotal: 77 });
  assert.deepEqual(steps.map((s) => s.state), ["done", "done", "done", "done", "done"]);
});

test("an older export without a recording block still loads", () => {
  const { answer, events } = fixture();
  const plain = answerToJSON(answer, events);
  const parsed = parseRecording(plain);
  assert.equal(parsed.recording, null);
  assert.equal(parsed.answer.claims.length, answer.claims.length);
  assert.match(recordingLabel(parsed.recording), /model not recorded · date not recorded/);
  assert.throws(() => parseRecording({ format: "something-else" }), /Not a RuleTrail answer file/);
  assert.throws(() => parseRecording({ format: "ruletrail-answer/1", answer: {}, events: [] }), /no answer/);
});

test("re-verification reads the live sections and marks a tampered quote as changed", async () => {
  const { answer } = parseRecording(fixture());
  const { result, events, fetcher, asked } = await reverify(answer, (args) => ({ approved: args.sources, denied: [] }));
  assert.equal(asked.length, 1);
  assert.equal(result.reverification.status, "reverified");
  const altered = answer.claims.find((c) => c.verified).citations[0];
  const shown = result.claims.find((c) => c.text === answer.claims.find((x) => x.verified).text).citations[0];
  assert.equal(shown.quote, altered.quote);
  assert.equal(shown.reverify, "changed");
  const all = marks(result);
  assert.equal(all.filter((m) => m === "changed").length, 1);
  assert.equal(all.filter((m) => m === "still_not").length, 1, "the planted misquote is still not found");
  assert.equal(all.filter((m) => m === "now").length, all.length - 2);
  // The live checker ran: hashes and quote checks are in the event log.
  assert.ok(events.events.some((e) => e.type === "hash_verified"));
  assert.ok(events.events.some((e) => e.type === "quote_checked" && e.status === "not_found"));
  assert.ok(fetcher.calls.some((u) => u.includes("/ruletrail/sections/")));
  // The recorded answer itself is not changed.
  assert.equal(answer.claims[0].citations[0].reverify, undefined);
});

test("with consent denied, nothing is fetched and the recording says not re-verified", async () => {
  const { answer } = parseRecording(fixture());
  const { result, fetcher } = await reverify(answer, (args) => ({ approved: [], denied: args.sources }));
  assert.equal(result.reverification.status, "not_reverified");
  assert.ok(marks(result).every((m) => m === "not"));
  assert.equal(fetcher.calls.length, 0);
  const closed = await reverify(answer, () => null);
  assert.equal(closed.result.reverification.status, "not_reverified");
  assert.equal(closed.fetcher.calls.length, 0);
});

test("the replay button shows only when the index lists a recording", () => {
  assert.equal(replayChoices({ format: "ruletrail-recordings/1", recordings: [] }).show, false);
  assert.equal(replayChoices(null).show, false);
  assert.equal(replayChoices({ format: "ruletrail-recordings/1", recordings: [{ file: "../secret.json" }, { file: "a b.json" }] }).show, false);
  const one = replayChoices({ format: "ruletrail-recordings/1", recordings: [{ file: "bread.json", title: "Bread" }] });
  assert.deepEqual([one.show, one.single.file], [true, "bread.json"]);
  const two = replayChoices({ format: "ruletrail-recordings/1", recordings: [{ file: "a.json" }, { file: "b.json" }] });
  assert.deepEqual([two.show, two.single, two.list.length], [true, null, 2]);
});

test("every shipped recording is listed correctly, loads, and comes from a real model", () => {
  const dir = new URL("../web/recordings/", import.meta.url);
  const { list } = replayChoices(JSON.parse(fs.readFileSync(new URL("index.json", dir), "utf8")));
  for (const entry of list) {
    const { answer, recording } = parseRecording(fs.readFileSync(new URL(entry.file, dir), "utf8"));
    assert.ok(recording, `${entry.file} has a recording block`);
    assert.ok(canSaveAsRecording(answer, recording), `${entry.file} is not from the scripted test router`);
    assert.equal(entry.model, recording.model, `${entry.file}: index model matches the file`);
  }
});

test("answers from the scripted test router can never be saved as recordings", () => {
  const { answer } = fixture();
  const scripted = recordingInfo({ model: "ruletrail-scripted-test", router: "http://127.0.0.1:8099/v1", mode: "fast" });
  assert.equal(canSaveAsRecording(answer, scripted), false);
  const real = recordingInfo({ model: "some-free-model", router: "https://router.example/v1", mode: "agent" });
  assert.equal(canSaveAsRecording(answer, real), false, "its summary is the scripted router's");
  assert.equal(canSaveAsRecording({ ...answer, summary: "Bread may be sold." }, real), true);
  assert.equal(canSaveAsRecording({ ...answer, summary: "Bread may be sold." }, null), false);
  assert.deepEqual(Object.keys(real).sort(), ["mode", "model", "recorded_at", "router_host"]);
  assert.equal(real.router_host, "router.example");
  const saved = JSON.parse(withRecording(answerToJSON({ ...answer, summary: "x" }, []), real));
  assert.deepEqual(saved.recording, real);
});

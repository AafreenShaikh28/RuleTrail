// Writes TEST_FIXTURE_recording.json, the recorded run the browser test replays.
//
// TEST FIXTURE ONLY. It is NOT a real model run and must never be shipped in
// frontend/web/recordings/. The "model" is the scripted test router's Fast mode replies
// (scripts/e2e/scripted_router.mjs), called in-process; the publisher files are read from
// the built bundles on disk. One verified quote is then altered on purpose, so the test
// can check that re-verification marks it "changed since recording".
//
// Build the publishers first (scripts/build_demo.sh), then:
//   node scripts/e2e/fixtures/make_test_recording.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConsentStore } from "../../../frontend/src/consent/consentStore.js";
import { EventLog } from "../../../frontend/src/events/eventLog.js";
import { AnswerStore } from "../../../frontend/src/app/answerStore.js";
import { RetrievalSession } from "../../../frontend/src/retrieval/session.js";
import { runFast } from "../../../frontend/src/fast/pipeline.js";
import { answerToJSON } from "../../../frontend/src/ui/exportAnswer.js";
import { withRecording } from "../../../frontend/src/replay/recording.js";
import { validateData } from "../../../vendor/agentify-website/runtime/actions.js";
import { scriptedReply } from "../scripted_router.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
export const FIXTURE = path.join(HERE, "TEST_FIXTURE_recording.json");
export const QUESTION = "Can I sell home-baked bread at a weekend market in Fernhill, and do I need a county permit?";
export const ALTERED_SUFFIX = " (altered by the test fixture)";

const config = JSON.parse(fs.readFileSync(path.join(ROOT, "frontend/config/local.json"), "utf8"));
const sources = config.sources;
const folderOf = new Map(sources.map((s) => [new URL(s.base_url).origin, s.level]));

// The publishers' local origins, served from publishers/<level>/dist.
async function diskFetch(url) {
  const parsed = new URL(url);
  const file = path.join(ROOT, "publishers", folderOf.get(parsed.origin) || "none", "dist", decodeURIComponent(parsed.pathname));
  try {
    return new Response(fs.readFileSync(file, "utf8"), { status: 200, headers: { "content-type": "application/json" } });
  } catch {
    return new Response("not found", { status: 404 });
  }
}

const events = new EventLog();
const answers = new AnswerStore();
const session = new RetrievalSession({ sources, consent: new ConsentStore(), events, fetchImpl: diskFetch });
const client = { chatJson: async (messages) => scriptedReply({ messages }).json };
const outcome = await runFast({ question: QUESTION, sources, session, events, answers, client, validate: validateData,
  askConsent: async (args) => ({ approved: args.sources, denied: [] }) });
if (!outcome.answered) throw new Error(`The scripted run did not answer: ${outcome.reason}`);

const data = JSON.parse(withRecording(answerToJSON(answers.latest(), events.currentQuestion()),
  { model: "TEST FIXTURE: scripted test router, not a model", router_host: "127.0.0.1:8099", recorded_at: new Date().toISOString(), mode: "fast" }));
const target = data.answer.claims.find((c) => c.verified).citations[0];
target.quote += ALTERED_SUFFIX;
data.test_fixture = "TEST FIXTURE for scripts/e2e/run_e2e.mjs and frontend/tests/replay.test.mjs. Not a real model run. "
  + `The first verified quote (${target.source} ${target.section_id}) was altered on purpose, so re-verification must report it as changed.`;
fs.writeFileSync(FIXTURE, `${JSON.stringify(data, null, 2)}\n`);
console.log(`Wrote ${path.relative(ROOT, FIXTURE)}: ${data.answer.claims.length} claims, ${data.events.length} events, altered ${target.source} ${target.section_id}.`);

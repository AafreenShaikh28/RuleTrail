// Run Fast mode's real pipeline (runFast) from Node over the evaluation questions.
//
//   export RT_EVAL_BASE_URL=...   # OpenAI-compatible router, e.g. https://router.example/v1
//   export RT_EVAL_MODEL=...      # model id at that router
//   export RT_EVAL_API_KEY=...    # your key; read from the environment only, never printed or saved
//   node eval/run_fast.mjs [--name my-run] [--delay-ms 3000] [--resume] [--only q01,q02]
//
// The publishers' files are served from the built bundles on disk (publishers/*/dist),
// the way the tests do, so no server is needed. Consent is approved for all three
// sources. Questions run one at a time, each in a fresh session, with --delay-ms between
// them and the model client's own retry and backoff on HTTP 429/503.
//
// Progress is saved after every question to eval/runs/<name>.json, in the format
// `node eval/evaluate.mjs --run` reads: {model, answers: {q01: <exported answer>}}, plus
// per-question meta {status, calls, fallback, duration_ms, error}. --resume skips the
// questions already finished (answered or no answer) and retries the ones that failed.
// No key, header or router credential is ever written.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConsentStore } from "../frontend/src/consent/consentStore.js";
import { EventLog } from "../frontend/src/events/eventLog.js";
import { AnswerStore } from "../frontend/src/app/answerStore.js";
import { RetrievalSession } from "../frontend/src/retrieval/session.js";
import { createModelClient } from "../frontend/src/fast/modelClient.js";
import { runFast } from "../frontend/src/fast/pipeline.js";
import { answerToJSON } from "../frontend/src/ui/exportAnswer.js";
import { validateData } from "../vendor/agentify-website/runtime/actions.js";
import { DEMO_SOURCES, demoFetch } from "../frontend/tests/helpers/demoFetch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RUN_FORMAT = "ruletrail-eval-run/1";
export const ENV = ["RT_EVAL_BASE_URL", "RT_EVAL_MODEL", "RT_EVAL_API_KEY"];

export function loadQuestions(file = path.join(ROOT, "eval/questions.json")) {
  return JSON.parse(fs.readFileSync(file, "utf8")).questions;
}

// One question in a fresh session, so each is scored on what it read itself.
async function askOne(question, { client, sources, fetchImpl }) {
  const events = new EventLog();
  const answers = new AnswerStore();
  const session = new RetrievalSession({ sources, consent: new ConsentStore(), events, fetchImpl });
  const outcome = await runFast({ question, sources, session, events, answers, client, validate: validateData,
    askConsent: async (args) => ({ approved: args.sources, denied: [] }) });
  return { outcome, answer: outcome.answered ? answers.latest() : null, events: events.currentQuestion() };
}

// Runs the questions and saves after each one. Returns the run object.
export async function runEvaluation({ questions, client, model, routerHost = "", out, delayMs = 3000, resume = false,
  secret = "", sources = DEMO_SOURCES, fetchImpl = demoFetch().impl, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log }) {
  const scrub = (text) => (secret ? String(text).split(secret).join("[key]") : String(text));
  let run = { format: RUN_FORMAT, system: "RuleTrail Fast mode", model, router_host: routerHost, started_at: new Date().toISOString(), answers: {}, meta: {} };
  if (resume && fs.existsSync(out)) {
    const saved = JSON.parse(fs.readFileSync(out, "utf8"));
    if (saved.model !== model) throw new Error(`${out} was made with model "${saved.model}", not "${model}". Use another --name.`);
    run = { ...run, ...saved, answers: saved.answers || {}, meta: saved.meta || {} };
  }
  const save = () => {
    run.updated_at = new Date().toISOString();
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${scrub(JSON.stringify(run, null, 2))}\n`);
  };
  const todo = questions.filter((q) => !["answered", "no_answer"].includes(run.meta[q.id]?.status));
  log(`${questions.length - todo.length} already done, ${todo.length} to run.`);
  for (const [i, q] of todo.entries()) {
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    const started = Date.now();
    let meta;
    try {
      const { outcome, answer, events } = await askOne(q.question, { client, sources, fetchImpl });
      meta = { status: outcome.answered ? "answered" : "no_answer", calls: outcome.stats.calls, fallback: outcome.stats.fallback,
        repaired: outcome.stats.repaired, evidence_only: outcome.stats.evidenceOnly, answer_status: answer?.status ?? null,
        duration_ms: Date.now() - started, error: outcome.answered ? null : scrub(outcome.reason) };
      if (answer) run.answers[q.id] = JSON.parse(answerToJSON(answer, events));
      else delete run.answers[q.id];
    } catch (error) {
      meta = { status: "error", calls: null, fallback: null, duration_ms: Date.now() - started, error: scrub(error.message).slice(0, 500) };
    }
    run.meta[q.id] = meta;
    save();
    log(`${q.id} ${meta.status}${meta.answer_status ? ` (${meta.answer_status})` : ""} · ${meta.calls ?? "?"} calls${meta.fallback ? " · BM25 fallback" : ""} · ${(meta.duration_ms / 1000).toFixed(1)} s${meta.error ? ` · ${meta.error.slice(0, 160)}` : ""}`);
  }
  save();
  return run;
}

function main() {
  const arg = (name, fallback = null) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const missing = ENV.filter((name) => !process.env[name]);
  if (missing.length) {
    console.error(`Missing environment variables: ${missing.join(", ")}. Set all of ${ENV.join(", ")} (see the header of this file).`);
    process.exit(2);
  }
  const router = process.env.RT_EVAL_BASE_URL.replace(/\/$/, "");
  const model = process.env.RT_EVAL_MODEL.trim();
  const key = process.env.RT_EVAL_API_KEY;
  let routerHost;
  try { routerHost = new URL(router).host; } catch { console.error("RT_EVAL_BASE_URL is not a valid URL."); process.exit(2); }
  if (!fs.existsSync(path.join(ROOT, "publishers/state/dist/ruletrail/tree.json"))) {
    console.error("The publisher bundles are not built. Run scripts/build_demo.sh first.");
    process.exit(2);
  }
  const name = arg("--name", `fast-${model.replace(/[^A-Za-z0-9._-]+/g, "_")}-${new Date().toISOString().slice(0, 10)}`);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) { console.error("--name may use letters, digits, '.', '-' and '_' only."); process.exit(2); }
  const out = path.join(ROOT, "eval/runs", `${name}.json`);
  const only = arg("--only");
  const questions = loadQuestions().filter((q) => !only || only.split(",").includes(q.id));
  const delayMs = Math.max(0, Number(arg("--delay-ms", "3000")) || 0);
  console.log(`Fast mode evaluation: ${questions.length} questions, model ${model} at ${routerHost}, ${delayMs} ms between questions.`);
  console.log(`Saving to ${path.relative(ROOT, out)} after each question.`);
  runEvaluation({ questions, client: createModelClient({ router, model, key }), model, routerHost, out, delayMs,
    resume: process.argv.includes("--resume"), secret: key })
    .then((run) => {
      const failed = Object.values(run.meta).filter((m) => m.status === "error").length;
      if (failed) console.log(`\n${failed} question(s) failed. Run again with --name ${name} --resume to retry them.`);
      console.log(`\nScore it:\n  node eval/evaluate.mjs --run eval/runs/${name}.json --out eval/results/${name}.json`);
    })
    .catch((error) => { console.error(`Evaluation stopped: ${String(error.message).split(key).join("[key]")}`); process.exit(1); });
}

if (import.meta.url === `file://${process.argv[1]}`) main();

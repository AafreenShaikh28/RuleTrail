// eval/run_fast.mjs with a fake model router (the scripted test router's Fast mode
// replies, in-process). No network and no real model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createModelClient } from "../src/fast/modelClient.js";
import { loadQuestions, runEvaluation } from "../../eval/run_fast.mjs";
import { scriptedReply } from "../../scripts/e2e/scripted_router.mjs";

const KEY = "sk-eval-test-secret-0123456789";
const ROOT = new URL("../../", import.meta.url).pathname;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rt-eval-"));

// A router that answers like a model, and fails on request for the question it is told to.
function fakeClient({ failOn = null } = {}) {
  let requests = 0;
  const fetchImpl = async (url, init) => {
    requests += 1;
    const body = JSON.parse(init.body);
    const user = body.messages.find((m) => m.role === "user")?.content || "";
    if (failOn && user.includes(failOn)) return new Response(`bad key ${KEY} rejected`, { status: 401 });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(scriptedReply(body).json) } }] }), { status: 200 });
  };
  const client = createModelClient({ router: "https://router.test/v1", model: "fake-model", key: KEY, fetchImpl, sleep: async () => {} });
  return { client, count: () => requests };
}
const quiet = () => {};

test("a run is saved in the format evaluate.mjs reads, and scores end to end", async () => {
  const out = path.join(tmp(), "run.json");
  const questions = loadQuestions();
  const { client } = fakeClient();
  const run = await runEvaluation({ questions, client, model: "fake-model", routerHost: "router.test", out, delayMs: 0, secret: KEY, log: quiet });
  assert.equal(Object.keys(run.meta).length, 24);
  const saved = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(saved.model, "fake-model");
  const answered = Object.entries(saved.meta).filter(([, m]) => m.status === "answered").map(([id]) => id);
  assert.ok(answered.length > 0);
  for (const id of answered) {
    assert.equal(saved.answers[id].format, "ruletrail-answer/1");
    assert.ok(Array.isArray(saved.answers[id].answer.claims));
    assert.ok(saved.meta[id].calls >= 2 && typeof saved.meta[id].duration_ms === "number" && "fallback" in saved.meta[id]);
  }
  const scored = path.join(path.dirname(out), "scored.json");
  execFileSync(process.execPath, [path.join(ROOT, "eval/evaluate.mjs"), "--run", out, "--out", scored], { encoding: "utf8" });
  const result = JSON.parse(fs.readFileSync(scored, "utf8"));
  assert.equal(result.system, "RuleTrail (fake-model)");
  assert.equal(result.summary.questions, 24);
  assert.equal(typeof result.summary.recall, "number");
});

test("--resume skips finished questions and reruns interrupted or failed ones", async () => {
  const out = path.join(tmp(), "run.json");
  const questions = loadQuestions().slice(0, 4);
  // An interrupted run: only the first two questions finished.
  await runEvaluation({ questions: questions.slice(0, 2), client: fakeClient().client, model: "fake-model", out, delayMs: 0, secret: KEY, log: quiet });
  const saved = JSON.parse(fs.readFileSync(out, "utf8"));
  saved.meta[questions[0].id].status = "error"; // as if it had crashed
  fs.writeFileSync(out, JSON.stringify(saved));
  const second = fakeClient();
  const run = await runEvaluation({ questions, client: second.client, model: "fake-model", out, delayMs: 0, resume: true, secret: KEY, log: quiet });
  assert.deepEqual(questions.map((q) => run.meta[q.id].status !== "error"), [true, true, true, true]);
  assert.deepEqual(run.meta[questions[1].id], saved.meta[questions[1].id], "the finished question was not run again");
  assert.ok(second.count() >= 6 && second.count() <= 9, `three questions ran (${second.count()} requests)`);
  await assert.rejects(runEvaluation({ questions, client: second.client, model: "other-model", out, resume: true, log: quiet }), /was made with model/);
});

test("the key never appears in the run file or the printed progress", async () => {
  const out = path.join(tmp(), "run.json");
  const questions = loadQuestions().slice(0, 2);
  const printed = [];
  const { client } = fakeClient({ failOn: questions[1].question });
  await runEvaluation({ questions, client, model: "fake-model", out, delayMs: 0, secret: KEY, log: (line) => printed.push(line) });
  const text = fs.readFileSync(out, "utf8");
  assert.ok(text.includes("HTTP 401") && text.includes("[key]"), "the failure is recorded, with the key redacted");
  assert.ok(!text.includes(KEY) && !printed.join("\n").includes(KEY));
  assert.ok(!/authorization|bearer/i.test(text));
});

test("the script refuses to start without its three environment variables", () => {
  const env = { ...process.env, RT_EVAL_BASE_URL: "", RT_EVAL_MODEL: "m", RT_EVAL_API_KEY: "" };
  let error;
  try { execFileSync(process.execPath, [path.join(ROOT, "eval/run_fast.mjs")], { env, encoding: "utf8", stdio: "pipe" }); } catch (e) { error = e; }
  assert.equal(error?.status, 2);
  assert.match(error.stderr, /Missing environment variables: RT_EVAL_BASE_URL, RT_EVAL_API_KEY/);
});

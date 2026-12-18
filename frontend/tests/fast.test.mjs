import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentStore } from "../src/consent/consentStore.js";
import { EventLog } from "../src/events/eventLog.js";
import { AnswerStore } from "../src/app/answerStore.js";
import { RetrievalSession } from "../src/retrieval/session.js";
import { answerToJSON } from "../src/ui/exportAnswer.js";
import { createModelClient, parseJsonBlock } from "../src/fast/modelClient.js";
import { cleanDraft, modeNote, openingQuote, runFast } from "../src/fast/pipeline.js";
import { readModelSettings } from "../src/fast/settings.js";
import { validateData } from "../../vendor/agentify-website/runtime/actions.js";
import { DEMO_SOURCES, demoFetch } from "./helpers/demoFetch.mjs";

const STATE = "brightwater-cottage-food", COUNTY = "alder-county-food-code", CITY = "fernhill-weekend-markets";
const KEY = "sk-test-secret-key-123";
const ALL = [STATE, COUNTY, CITY];
const QUESTION = "Can I sell home-baked bread at a weekend market?";

const PICKS = { sections: [{ source: STATE, section_id: "s3.1", reason: "foods" }, { source: STATE, section_id: "s4.3", reason: "markets" }] };
const GOOD = { status: "answered", summary: "In this fictional jurisdiction, bread may be sold.", conflicts: [], gaps: [],
  claims: [{ text: "Bread may be sold.", citations: [{ source: STATE, section_id: "s3.1", quote: "A cottage food operation may sell breads, rolls and bagels" }] }] };
const BAD = { ...GOOD, claims: [{ text: "Anything may be sold.", citations: [{ source: STATE, section_id: "s3.1", quote: "bread may be sold anywhere without limits" }] }] };

const completion = (content) => new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] }), { status: 200 });

// Each entry answers one request: an object or string is the model's content; a Response is sent as is.
function fakeRouter(replies) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    const next = replies.shift();
    assert.ok(next !== undefined, "unexpected model request");
    return next instanceof Response ? next : completion(next);
  };
  return { fetchImpl, requests };
}

async function ask(replies, { approve = ALL, budget, question = QUESTION } = {}) {
  const events = new EventLog();
  const fetcher = demoFetch();
  const session = new RetrievalSession({ sources: DEMO_SOURCES, consent: new ConsentStore(), events, fetchImpl: fetcher.impl });
  const answers = new AnswerStore();
  const router = fakeRouter([...replies]);
  const client = createModelClient({ router: "https://router.test/v1", model: "free-model", key: KEY, fetchImpl: router.fetchImpl, sleep: async () => {} });
  const outcome = await runFast({ question, sources: DEMO_SOURCES, session, events, answers, client, validate: validateData, budget,
    askConsent: async (args) => ({ approved: approve, denied: args.sources.filter((id) => !approve.includes(id)) }) });
  return { outcome, events, session, answers, router, fetcher };
}
const types = (events) => events.events.map((e) => e.type);

test("happy path: a verified answer from two model calls, with the events the map needs", async () => {
  const { outcome, answers, router, events } = await ask([PICKS, GOOD]);
  assert.deepEqual([outcome.answered, outcome.stats], [true, { calls: 2, fallback: false, repaired: false, evidenceOnly: false }]);
  assert.equal(router.requests.length, 2);
  assert.equal(answers.latest().claims[0].verified, true);
  assert.equal(answers.latest().budget.limit, 16);
  for (const type of ["question_started", "source_approved", "budget_set", "index_fetched", "sections_picked", "section_selected", "hash_verified", "quote_checked", "answer_submitted"]) {
    assert.ok(types(events).includes(type), type);
  }
  const [{ init, body }] = router.requests;
  assert.equal(init.credentials, "omit");
  assert.equal(init.headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.reasoning_effort, "low");
  assert.equal(body.stream, true);
  assert.equal(modeNote(outcome.stats), "Fast mode · 2 model calls");
});

test("invalid JSON from call 1 falls back to BM25 over the outlines", async () => {
  const { outcome, events } = await ask(["I think you should read everything.", GOOD]);
  assert.equal(outcome.stats.fallback, true);
  const picked = events.events.find((e) => e.type === "sections_picked");
  assert.equal(picked.method, "bm25");
  assert.ok(picked.count > 0 && picked.count <= 8);
  assert.equal(outcome.answered, true);
});

test("unknown section ids fall back to BM25 and are never requested", async () => {
  const { outcome, fetcher } = await ask([{ sections: [{ source: STATE, section_id: "s99" }, { source: "nope", section_id: "s1" }] }, GOOD]);
  assert.equal(outcome.stats.fallback, true);
  assert.ok(!fetcher.calls.some((u) => u.includes("s99")));
});

test("a 429 is retried after Retry-After and the answer is produced", async () => {
  const busy = () => new Response("slow down", { status: 429, headers: { "Retry-After": "1" } });
  const { outcome, events, router } = await ask([busy(), PICKS, GOOD]);
  assert.equal(outcome.answered, true);
  assert.equal(outcome.stats.calls, 2);
  assert.equal(router.requests.length, 3);
  assert.ok(events.events.some((e) => e.type === "model_call" && e.status === "retry" && e.http === 429));
});

test("rate limits give up after four attempts with a message", async () => {
  const router = fakeRouter([1, 2, 3, 4].map(() => new Response("", { status: 429 })));
  const waits = [];
  const client = createModelClient({ router: "https://router.test/v1", model: "m", key: KEY, fetchImpl: router.fetchImpl, sleep: async (ms) => waits.push(ms) });
  await assert.rejects(client.chatJson([]), /rate limiting/);
  assert.deepEqual(waits, [2000, 4000, 8000]);
});

test("refused optional fields are dropped one at a time, and remembered", async () => {
  const router = fakeRouter([new Response("Unknown name \"reasoning_effort\"", { status: 400 }), { ok: 1 },
    { ok: 2 }, new Response("response_format unsupported", { status: 400 }), { ok: 3 }]);
  const client = createModelClient({ router: "https://router.test/v1", model: "m", key: KEY, fetchImpl: router.fetchImpl });
  assert.deepEqual(await client.chatJson([]), { ok: 1 });
  assert.deepEqual([router.requests[1].body.reasoning_effort, router.requests[1].body.response_format], [undefined, { type: "json_object" }]);
  assert.deepEqual(await client.chatJson([]), { ok: 2 });
  assert.equal(router.requests[2].body.reasoning_effort, undefined); // remembered from the first call
  assert.deepEqual(await client.chatJson([]), { ok: 3 });
  assert.equal(router.requests[4].body.response_format, undefined);
});

// A streamed reply: each item is an SSE line or a pause in ms; "hang" never ends the stream.
function streamed(items) {
  return (url, { signal }) => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        signal.addEventListener("abort", () => controller.error(new Error("aborted")));
        for (const item of items) {
          if (item === "hang") return;
          if (typeof item === "number") await new Promise((r) => setTimeout(r, item));
          else controller.enqueue(encoder.encode(`${item}\n`));
        }
        controller.close();
      },
    });
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
}
const delta = (fields) => `data: ${JSON.stringify({ choices: [{ delta: fields }] })}`;

test("a streamed reply is put together; reasoning text is not part of it", async () => {
  const progress = [];
  const fetchImpl = streamed([": keep-alive", delta({ reasoning: "Let me think {not json}" }), delta({ content: '{"sections":' }), "", delta({ content: '[{"a":1}]}' }), "data: [DONE]"]);
  const client = createModelClient({ router: "https://router.test/v1", model: "m", key: KEY, fetchImpl });
  assert.deepEqual(await client.chatJson([], { onProgress: (n) => progress.push(n) }), { sections: [{ a: 1 }] });
  assert.deepEqual(progress, [12, 22]);
});

test("silence is limited separately before the first piece, between pieces, and in total", async () => {
  const make = (items, limits) => createModelClient({ router: "https://router.test/v1", model: "m", key: KEY, fetchImpl: streamed(items), ...limits });
  await assert.rejects(make(["hang"], { firstChunkMs: 20 }).chatJson([]), /did not start answering within/);
  // Slow to start but then steady: allowed, because only the first wait is long.
  assert.deepEqual(await make([40, delta({ content: "{}" })], { firstChunkMs: 200, idleMs: 20 }).chatJson([]), {});
  await assert.rejects(make([delta({ content: "{" }), "hang"], { idleMs: 20 }).chatJson([]), /stopped sending in the middle/);
  await assert.rejects(make([delta({ content: "{" }), 15, delta({ content: " " }), 15, delta({ content: " " }), "hang"], { idleMs: 30, totalMs: 25 }).chatJson([]), /took longer than/);
});

test("an error inside a stream is reported without the key", async () => {
  const fetchImpl = streamed([`data: ${JSON.stringify({ error: { code: 429, message: `quota for ${KEY}` } })}`]);
  const client = createModelClient({ router: "https://router.test/v1", model: "m", key: KEY, fetchImpl });
  const error = await client.chatJson([]).catch((e) => e);
  assert.equal(error.kind, "rate_limit");
  assert.ok(!error.message.includes(KEY));
});

test("when the model cannot write, the answer shows the verified sections instead", async () => {
  const timeout = new Response("deadline exceeded", { status: 504 });
  const { outcome, answers, router } = await ask([PICKS, timeout]);
  assert.deepEqual([outcome.answered, outcome.stats.evidenceOnly, router.requests.length], [true, true, 2]); // no repair after a timeout
  const answer = answers.latest();
  assert.equal(answer.evidence_only, true);
  assert.ok(answer.claims.length >= 2 && answer.claims.every((c) => c.verified));
  assert.ok(answer.gaps.some((g) => /did not write an answer/.test(g)));
  assert.match(modeNote(outcome.stats), /only the verified sections/);
});

test("an opening quote is an exact part of the text", () => {
  const text = "  Short.  A cottage food operation may sell bread; other foods need a permit. More text.";
  assert.equal(openingQuote(text), "Short.  A cottage food operation may sell bread;");
  assert.ok(text.includes(openingQuote(text)));
  assert.equal(openingQuote("Too short"), null);
});

test("JSON is read through code fences and reasoning text", () => {
  assert.deepEqual(parseJsonBlock('<think>{no}</think>Sure:\n```json\n{"a":"}{"}\n```'), { a: "}{" });
  assert.throws(() => parseJsonBlock("no json here"), /JSON/);
});

test("a failed quote gets exactly one repair call", async () => {
  const fixed = await ask([PICKS, BAD, GOOD]);
  assert.deepEqual([fixed.router.requests.length, fixed.outcome.stats.repaired], [3, true]);
  assert.equal(fixed.answers.latest().claims[0].verified, true);
  assert.match(fixed.router.requests[2].body.messages[1].content, /without limits/);

  const still = await ask([PICKS, BAD, BAD]);
  assert.equal(still.router.requests.length, 3);
  assert.equal(still.answers.latest().claims[0].verified, false);
});

test("a malformed answer uses the single repair; still malformed shows the verified sections", async () => {
  const repaired = await ask([PICKS, { status: "answered" }, GOOD]);
  assert.deepEqual([repaired.outcome.answered, repaired.router.requests.length], [true, 3]);
  const failed = await ask([PICKS, "not json", "still not json"]);
  assert.deepEqual([failed.outcome.stats.evidenceOnly, failed.router.requests.length, failed.answers.latest().evidence_only], [true, 3, true]);
});

test("a denied source is never fetched, and a reference into it becomes a gap", async () => {
  const { fetcher, answers, events } = await ask([PICKS, GOOD], { approve: [STATE] });
  assert.ok(fetcher.calls.length > 0);
  assert.ok(fetcher.calls.every((u) => u.startsWith("https://state.test/")), fetcher.calls.join(" "));
  assert.ok(answers.latest().gaps.some((g) => /did not allow/.test(g)));
  assert.ok(types(events).includes("ref_needs_consent"));
});

test("nothing allowed means no model call and no fetch", async () => {
  const { outcome, router, fetcher } = await ask([], { approve: [] });
  assert.deepEqual([outcome.answered, router.requests.length, fetcher.calls.length], [false, 0, 0]);
});

test("the section budget is never exceeded", async () => {
  const many = { sections: ["s1.1", "s1.2", "s1.3", "s2.1", "s2.2", "s3.1", "s3.2", "s4.1", "s4.2", "s4.3", "s4.4", "s5.1", "s5.2"].map((section_id) => ({ source: STATE, section_id })) };
  for (const budget of [3, 16]) {
    const { session, fetcher, events } = await ask([many, GOOD], { budget });
    assert.ok(session.budget.used <= budget);
    assert.ok(fetcher.calls.filter((u) => u.includes("/sections/")).length <= budget);
    assert.equal(events.events.filter((e) => e.type === "ref_followed" && !session.evidenceRecord(e.target_source, e.target_node)).length, 0);
  }
});

test("the key never appears in events or the exported answer", async () => {
  const echo = new Response(`invalid key ${KEY}`, { status: 401 });
  const failed = await ask([PICKS, echo]);
  assert.equal(failed.outcome.stats.evidenceOnly, true);
  assert.ok(!JSON.stringify([failed.events, failed.outcome, failed.answers.latest()]).includes(KEY));
  const ok = await ask([PICKS, GOOD]);
  assert.ok(!answerToJSON(ok.answers.latest(), ok.events.events).includes(KEY));
});

test("cleanDraft drops what does not fit and never edits a quote", () => {
  const draft = cleanDraft({ status: "sure", summary: " A summary long enough. ", claims: [{ text: "Claim one.", extra: 1,
    citations: [{ source: STATE, section_id: "s3.1", quote: "short" }, { source: STATE, section_id: "s3.1", quote: "  a quote of enough length  " }] }], conflicts: "none" });
  assert.deepEqual([draft.status, draft.summary, draft.conflicts, draft.gaps], ["partial", "A summary long enough.", [], []]);
  assert.deepEqual(draft.claims[0].citations.map((c) => c.quote), ["  a quote of enough length  "]);
});

test("settings follow the runtime's defaults and never point the key at a publisher", () => {
  const byok = (setup) => ({ getSelectedByokProfile: () => null, loadTabByokSetup: () => setup });
  const manifest = { llm_router: { byok_router: "https://default.test/v1" } };
  const network = { llm_config: { model_name: "network-model" } };
  assert.deepEqual(readModelSettings({ byok: byok({ key: KEY, router: "", model: "" }), manifest, network }),
    { ok: true, key: KEY, router: "https://default.test/v1", model: "network-model" });
  assert.equal(readModelSettings({ byok: byok({ key: "", router: "", model: "" }), manifest, network }).ok, false);
  assert.equal(readModelSettings({ byok: byok({ key: KEY, router: "https://state.test/v1", model: "m" }), manifest, network, publisherOrigins: ["https://state.test"] }).ok, false);
});

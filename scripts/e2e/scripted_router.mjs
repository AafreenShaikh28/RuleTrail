// TEST ONLY. A scripted stand-in for an LLM router, used by the browser end-to-end test
// (scripts/e2e/run_e2e.mjs). It is NOT a model and proves nothing about model quality:
// it plays a fixed conversation so the test can check the plumbing around the model
// (consent, cross-origin fetches, hash checks, quote verification, the answer card, and
// where the visitor's key goes). The official conformance checker uses the same idea.
//
// It speaks the OpenAI-compatible streaming chat API that the reference runtime calls
// (POST /v1/chat/completions, SSE). It recognizes which RuleTrail agent is calling from
// the tools that agent offers, and decides the next step from the tool results already
// in the conversation. Every quote it passes on is copied from a section text that a
// tool returned in the browser; nothing is invented, except one claim that is
// deliberately misquoted (marked PLANTED below) to prove the browser's own re-check
// marks it unverified even when the "model" fails to drop it.
//
//   node scripts/e2e/scripted_router.mjs --port 8099 --key <test key> --log router.jsonl

import http from "node:http";
import fs from "node:fs";

// The reading plan the scripted scout returns. Section ids come from the demo bundles.
const PLAN = [
  { source: "brightwater-cottage-food", section_id: "s3.1", reason: "which home-made foods may be sold" },
  { source: "brightwater-cottage-food", section_id: "s4.3", reason: "sales at markets" },
  { source: "brightwater-cottage-food", section_id: "s1.3", reason: "the state's declared relation to local rules" },
  { source: "alder-county-food-code", section_id: "s5.2", reason: "county permit for temporary food events" },
  { source: "fernhill-weekend-markets", section_id: "s3.2", reason: "city rule for food vendors" },
  { source: "fernhill-weekend-markets", section_id: "s4.1", reason: "market hours" },
];
// RuleTrail's directory (the navigator gets it in its instructions, not from a tool).
const SOURCES = ["brightwater-cottage-food", "alder-county-food-code", "fernhill-weekend-markets"];
// The two provisions the scripted writer reports as a conflict.
const CONFLICT = [
  { source: "brightwater-cottage-food", section_id: "s1.3" },
  { source: "alder-county-food-code", section_id: "s5.2" },
];
export const PLANTED_QUOTE = "Cottage food sales are unlimited at every market in the Commonwealth.";
const MARKER = "EVIDENCE_JSON:";

// ------------------------------------------------------------------ conversation helpers

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// A tool result's content: website tools return JSON; agents return text, sometimes
// wrapped as {cruse:1, text}.
function resultText(content) {
  const json = parseJson(content);
  if (json && typeof json.text === "string" && json.cruse) return json.text;
  return String(content ?? "");
}

// The calls made so far, in order, each with its parsed result.
function history(messages) {
  const results = new Map(messages.filter((m) => m.role === "tool").map((m) => [m.tool_call_id, m.content]));
  const calls = [];
  for (const m of messages) {
    for (const call of m.role === "assistant" ? m.tool_calls || [] : []) {
      const content = results.get(call.id);
      // The runtime wraps website tool results as {action, requestId, status, result}.
      const parsed = parseJson(content);
      const json = parsed && parsed.status && Object.hasOwn(parsed, "result") ? parsed.result : parsed;
      calls.push({ name: call.function.name, args: parseJson(call.function.arguments) || {}, content, json });
    }
  }
  return calls;
}

// Find the first object (depth-first) that has the given key; tool results may be wrapped.
function findKey(value, key) {
  if (!value || typeof value !== "object") return undefined;
  if (Object.hasOwn(value, key)) return value[key];
  for (const child of Object.values(value)) {
    const found = findKey(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

function userText(messages) {
  return [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
}

// A quote must be copied exactly from the text. Section texts from PDFs keep their line
// breaks, so take the first sentence from the raw text rather than a flattened copy.
function exactFirstSentence(text) {
  const raw = String(text);
  const match = raw.match(/^[\s\S]*?[.;:](?=\s|$)/);
  return (match ? match[0] : raw).trim().slice(0, 400);
}

let callCounter = 0;
const toolCall = (name, args) => ({ name, args, id: `call_${++callCounter}` });

// ------------------------------------------------------------------ the four agents

function navigator(messages) {
  const calls = history(messages);
  const done = (name) => calls.find((c) => c.name === name);
  const question = userText(messages);
  if (!done("website_request_source_access")) {
    return { tools: [toolCall("website_request_source_access", {
      question, sources: SOURCES, reason: "These state, county and city rulebooks may each regulate selling home-made food at a market.", section_budget: 12 })] };
  }
  const access = done("website_request_source_access").json || {};
  const allowed = findKey(access, "allowed") || [];
  if (!access.ok || allowed.length === 0) {
    const why = access.ok ? "you did not allow any source" : (findKey(access, "reason") || "access was not granted");
    return { text: `(Scripted test reply) I could not look anything up: ${why}. I have not answered from general knowledge.` };
  }
  if (!done("source_scout")) return { tools: [toolCall("source_scout", { request: `Question: ${question}\nAllowed sources: ${allowed.join(", ")}` })] };
  if (!done("section_reader")) return { tools: [toolCall("section_reader", { request: `Question: ${question}\nPlan:\n${resultText(done("source_scout").content)}` })] };
  if (!done("answer_writer")) return { tools: [toolCall("answer_writer", { request: `Question: ${question}\nEvidence:\n${resultText(done("section_reader").content)}` })] };
  return { text: "(Scripted test reply) The answer card shows what each synthetic rulebook says, with verified quotes, one conflict and one gap." };
}

function sourceScout(messages) {
  const calls = history(messages);
  const allowed = PLAN.map((p) => p.source).filter((s, i, all) => all.indexOf(s) === i && userText(messages).includes(s));
  if (!calls.some((c) => c.name === "website_fetch_index")) {
    // One turn: the outline of every allowed source, and (in parallel, since consent
    // already loaded the indexes) one branch that turns out to be a dead end.
    const probe = allowed.includes("alder-county-food-code") ? [toolCall("website_list_children", { source: "alder-county-food-code", node_id: "s6.1" })] : [];
    return { tools: [toolCall("website_fetch_index", { sources: allowed }), ...probe] };
  }
  const plan = PLAN.filter((p) => allowed.includes(p.source));
  return { text: `(Scripted test reply) Reading plan:\n${plan.map((p) => `- ${p.source} ${p.section_id}: ${p.reason}`).join("\n")}\nDead end: alder-county-food-code s6.1 (Inspection) has no subsections and is not relevant.` };
}

function sectionReader(messages) {
  const calls = history(messages);
  const planText = userText(messages);
  const plan = PLAN.filter((p) => planText.includes(`${p.source} ${p.section_id}`));
  const read = calls.find((c) => c.name === "website_read_sections");
  if (!read) {
    return { tools: [toolCall("website_read_sections", { sections: plan.map(({ source, section_id }) => ({ source, section_id })), reason: "planned sections" })] };
  }
  const sections = (findKey(read.json, "sections") || []).filter((s) => s.ok);
  // Follow the first cross-publisher reference the read sections list.
  const followed = calls.find((c) => c.name === "website_follow_ref");
  if (!followed) {
    for (const section of sections) {
      const ref = (section.references || []).find((r) => r.kind === "external" && r.status === "resolved");
      if (ref) return { tools: [toolCall("website_follow_ref", { source: section.source, ref_id: ref.ref_id })] };
    }
  }
  const evidence = sections.map((s) => ({ source: s.source, section_id: s.section_id, title: s.title, pages: s.pages, quote: exactFirstSentence(s.text) }));
  const failed = (findKey(read.json, "sections") || []).filter((s) => !s.ok).map((s) => `${s.source} ${s.section_id}: ${s.reason}`);
  return { text: `(Scripted test reply) Quotes copied from the sections read.${failed.length ? ` Failed: ${failed.join("; ")}.` : ""}\n${MARKER}${JSON.stringify(evidence)}` };
}

function answerWriter(messages) {
  const calls = history(messages);
  const request = userText(messages);
  const start = request.indexOf(MARKER);
  const evidence = start >= 0 ? parseJson(request.slice(start + MARKER.length).trim()) || [] : [];
  const draft = draftAnswer(evidence);

  // The scripted writer submits once and does not use the offered revision, so the
  // PLANTED quote stays on the card as not verified.
  if (!calls.some((c) => c.name === "website_submit_answer")) {
    return { tools: [toolCall("website_submit_answer", draft)] };
  }
  return { text: "(Scripted test reply) The answer is shown to the visitor." };
}

// The answer both modes' scripted writers give, from the evidence they were shown.
function draftAnswer(evidence) {
  const cite = (source, section_id) => {
    const e = evidence.find((x) => x.source === source && x.section_id === section_id);
    return e ? { source, section_id, quote: e.quote } : null;
  };
  // An answer keeps at most 12 claims, so leave room for the planted one.
  const claims = evidence.slice(0, 11).map((e) => ({ text: `${e.title} (${e.source} ${e.section_id}) applies to this question.`, citations: [cite(e.source, e.section_id)] }));
  // PLANTED: a misquotation the scripted "model" keeps, to test the browser's re-check.
  if (evidence.some((e) => e.source === "brightwater-cottage-food")) {
    claims.push({ text: "There is no limit on cottage food sales at markets.", citations: [{ source: "brightwater-cottage-food", section_id: "s4.3", quote: PLANTED_QUOTE }] });
  }
  const [a, b] = CONFLICT.map((p) => cite(p.source, p.section_id));
  const conflicts = a && b ? [{ topic: "Whether a county permit is needed for cottage food at events", a, b }] : [];

  return {
    status: claims.length ? "partial" : "not_found",
    summary: "(Scripted test answer) What the synthetic state, county and city rulebooks say about selling home-made bread at a Fernhill weekend market.",
    claims: claims.filter((c) => c.citations.every(Boolean)), conflicts,
    gaps: ["Sales tax is not covered by these rulebooks."],
  };
}

const AGENTS = [
  ["website_request_source_access", "navigator", navigator],
  ["website_fetch_index", "source_scout", sourceScout],
  ["website_read_sections", "section_reader", sectionReader],
  ["website_submit_answer", "answer_writer", answerWriter],
];

export function scriptedReply(body) {
  const fast = fastMode(body.messages || []);
  if (fast) return fast;
  const toolNames = (body.tools || []).map((t) => t.function?.name);
  const agent = AGENTS.find(([tool]) => toolNames.includes(tool));
  if (!agent) return { agent: "unknown", text: "(Scripted test reply) This test router only plays RuleTrail's four agents." };
  return { agent: agent[1], ...agent[2](body.messages || []) };
}

// ------------------------------------------------------------------ Fast mode

// Fast mode sends no tools and asks for one JSON object per step. The step is named in the
// system prompt; section texts arrive as JSON inside <publisher_data>.
function fastMode(messages) {
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const step = system.match(/^RuleTrail Fast mode\. STEP: (\w+)/)?.[1];
  if (!step) return null;
  const blockText = userText(messages).match(/<publisher_data>\n([\s\S]*?)\n<\/publisher_data>/)?.[1];
  const block = parseJson(blockText) || [];
  if (step === "pick") {
    const allowed = block.map((index) => index.source);
    return { agent: "fast_pick", json: { sections: PLAN.filter((p) => allowed.includes(p.source)) } };
  }
  const evidence = block.map((s) => ({ source: s.source, section_id: s.section_id, title: s.title, quote: exactFirstSentence(s.text) }));
  return { agent: `fast_${step}`, json: draftAnswer(evidence) };
}

// ------------------------------------------------------------------ HTTP

function sse(res, reply) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
  const chunk = (delta, finish = null) => res.write(`data: ${JSON.stringify({ model: "ruletrail-scripted-test", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  if (reply.tools) {
    reply.tools.forEach((call, index) => chunk({ tool_calls: [{ index, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }] }));
    chunk({}, "tool_calls");
  } else {
    for (const piece of reply.text.match(/.{1,40}/gs)) chunk({ content: piece });
    chunk({}, "stop");
  }
  res.end("data: [DONE]\n\n");
}

function main() {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const port = Number(arg("--port", "8099"));
  const expectedKey = arg("--key", "");
  const logFile = arg("--log", null);
  const log = (entry) => logFile && fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);

  http.createServer((req, res) => {
    const origin = req.headers.origin || "";
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "ruletrail-scripted-test" }] }));
      return;
    }
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") { res.writeHead(404); res.end(); return; }
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const body = parseJson(raw) || {};
      const reply = scriptedReply(body);
      // Log whether the key arrived, never the key itself.
      log({ time: new Date().toISOString(), origin, agent: reply.agent, key_matches: req.headers.authorization === `Bearer ${expectedKey}`,
        messages: (body.messages || []).length,
        last_tool_result: String([...(body.messages || [])].reverse().find((m) => m.role === "tool")?.content ?? "").slice(0, 300),
        reply: reply.tools ? reply.tools.map((t) => t.name) : reply.json ? "json" : "text" });
      // Fast mode asks for a stream; send its JSON in small pieces, as a real router does.
      if (reply.json && body.stream) {
        sse(res, { text: JSON.stringify(reply.json) });
        return;
      }
      if (reply.json) {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ model: "ruletrail-scripted-test", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(reply.json) }, finish_reason: "stop" }] }));
        return;
      }
      sse(res, reply);
    });
  }).listen(port, "127.0.0.1", () => console.log(`Scripted test router (not a model) at http://127.0.0.1:${port}/v1`));
}

if (import.meta.url === `file://${process.argv[1]}`) main();

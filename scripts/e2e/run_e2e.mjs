// Browser end-to-end test of the RuleTrail network across four local origins.
//
// It serves the built frontend and the three demo publishers (as scripts/dev.sh does),
// starts the TEST-ONLY scripted router (scripts/e2e/scripted_router.mjs, not a model),
// and drives headless Chrome through three scenarios:
//   A. allow all sources: the four agents fetch, verify and show an answer card;
//   B. allow none: no publisher data is fetched and nothing is answered;
//   C. close the consent dialog with Escape: same, nothing runs.
//   D. Fast mode with all sources allowed.
//   E. replay a recorded run with no key: the TEST FIXTURE recording
//      (scripts/e2e/fixtures/TEST_FIXTURE_recording.json, served by request interception,
//      never copied into dist) is replayed and re-verified against the live publishers.
// Then it checks the server logs: no publisher received an Authorization header, a
// cookie, or the test key, and the key went only to the router.
//
// Build first: scripts/build_demo.sh && node frontend/build.mjs --config frontend/config/local.json --out frontend/dist
// Run:         node scripts/e2e/run_e2e.mjs [--out .logs/e2e] [--headed]
// Ports 8080-8083 and 8099 must be free.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Browser } from "./cdp.mjs";
import { PLANTED_QUOTE } from "./scripted_router.mjs";

const FIXTURE_FILE = "TEST_FIXTURE_recording.json";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const OUT = path.resolve(arg("--out", path.join(ROOT, ".logs/e2e")));
const HEADED = process.argv.includes("--headed");
const APP = "http://app.localhost:8080/";
const ROUTER = "http://127.0.0.1:8099/v1";
const QUESTION = "Can I sell home-baked bread at a weekend market in Fernhill, and do I need a county permit?";
// A throwaway key made for this run. It is not a real provider key.
const TEST_KEY = `rt-e2e-test-${randomBytes(12).toString("hex")}`;

const SITES = [
  { name: "frontend", dir: "frontend/dist", port: 8080, host: "127.0.0.1" },
  { name: "state", dir: "publishers/state/dist", port: 8081, host: "127.0.0.1", origin: "http://localhost:8081" },
  { name: "county", dir: "publishers/county/dist", port: 8082, host: "::1", origin: "http://[::1]:8082" },
  { name: "city", dir: "publishers/city/dist", port: 8083, host: "127.0.0.1", origin: "http://127.0.0.1:8083" },
];
const PUBLISHERS = SITES.filter((s) => s.origin);

// ------------------------------------------------------------------ results

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

// ------------------------------------------------------------------ servers and logs

const children = [];
function start(command, args) {
  const child = spawn(process.execPath, [command, ...args], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  children.push(child);
}
const logFile = (name) => path.join(OUT, `${name}.jsonl`);
const readLog = (name) => fs.existsSync(logFile(name))
  ? fs.readFileSync(logFile(name), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const dataRequests = (name, since = 0) => readLog(name).slice(since).filter((e) => e.path.startsWith("/ruletrail/"));

async function waitForUrl(url) {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(url)).status < 500) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Not reachable: ${url}`);
}

function prerequisites() {
  for (const site of SITES) {
    if (!fs.existsSync(path.join(ROOT, site.dir, "index.html"))) throw new Error(`Missing ${site.dir}. Build first (see the header of this file).`);
  }
  const directory = JSON.parse(fs.readFileSync(path.join(ROOT, "frontend/dist/sources.json"), "utf8"));
  const origins = (directory.sources || directory).map((s) => new URL(s.base_url).origin).sort();
  const expected = PUBLISHERS.map((p) => new URL(p.origin).origin).sort();
  if (JSON.stringify(origins) !== JSON.stringify(expected)) {
    throw new Error(`frontend/dist was built for ${origins.join(", ")}; rebuild it with frontend/config/local.json.`);
  }
}

// ------------------------------------------------------------------ page helpers

// Runs in the page before its scripts: give this tab the test router and key, the way the
// runtime's settings panel would after "Save and start". Only on the frontend's origin.
const SETUP = `if (location.origin === ${JSON.stringify(new URL(APP).origin)}) {
  sessionStorage.setItem("nsweb-byok-tab-key", ${JSON.stringify(TEST_KEY)});
  sessionStorage.setItem("nsweb-byok-model", "ruletrail-scripted-test");
  sessionStorage.setItem("nsweb-byok-router", ${JSON.stringify(ROUTER)});
  localStorage.setItem("ruletrail-mode", "agent");
}`;
// Scenario D runs the same page in Fast mode.
const FAST_SETUP = SETUP.replace('"ruletrail-mode", "agent"', '"ruletrail-mode", "fast"');

async function openApp(browser, setup = SETUP) {
  const page = await browser.newPage();
  await page.goto(APP, { beforeLoad: setup });
  await page.waitFor(`document.querySelector("#ns-input") && !document.querySelector("#ns-send").disabled && window.__nsweb`, { what: "the assistant to load" });
  return page;
}

async function ask(page, question) {
  await page.evaluate(`(() => { const i = document.querySelector("#ns-input"); i.value = ${JSON.stringify(question)}; i.dispatchEvent(new Event("input")); document.querySelector("#ns-send").click(); })()`);
  return page.waitFor(`(() => { const d = document.querySelector("dialog.consent-dialog[open]");
    return d && { text: d.textContent, boxes: [...d.querySelectorAll("input[type=checkbox]")].map((b) => ({ id: b.id, checked: b.checked })) }; })()`,
  { what: "RuleTrail's consent dialog" });
}

const clickButton = (page, label) => page.evaluate(`[...document.querySelectorAll("dialog.consent-dialog button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
const lastBotMessage = `[...document.querySelectorAll("#ns-msgs .ns-msg.bot")].map((m) => m.textContent).pop() || ""`;
const turnIdle = `document.querySelector(".ns-inputbar")?.dataset.turnActive === "false"`;

// ------------------------------------------------------------------ scenarios

async function scenarioAllow(browser) {
  console.log("\nScenario A: allow all listed sources");
  const page = await openApp(browser);
  const before = Object.fromEntries(PUBLISHERS.map((p) => [p.name, readLog(p.name).length]));
  const dialog = await ask(page, QUESTION);
  check("A: consent dialog lists all three publisher origins", PUBLISHERS.every((p) => dialog.text.includes(p.origin)), PUBLISHERS.map((p) => p.origin).join(", "));
  check("A: nothing is pre-approved (all boxes start unchecked)", dialog.boxes.length === 3 && dialog.boxes.every((b) => !b.checked));
  check("A: no rulebook data fetched before consent", PUBLISHERS.every((p) => dataRequests(p.name, before[p.name]).length === 0));
  await clickButton(page, "Allow all listed");

  await page.waitFor(`document.querySelector("#answer-card .answer-head")`, { timeoutMs: 60000, what: "the answer card" });
  await page.waitFor(turnIdle, { timeoutMs: 30000, what: "the turn to finish" });
  const card = await page.evaluate(`(() => {
    const c = document.querySelector("#answer-card");
    return {
      status: c.querySelector(".answer-head .badge")?.textContent,
      verifiedCitations: c.querySelectorAll(".claims .citation.is-verified").length,
      disputed: [...c.querySelectorAll(".key-points .claim-disputed a")].map((e) => c.querySelector(e.getAttribute("href")) ? e.closest("li").dataset.cite : "broken link"),
      unverifiedClaims: [...c.querySelectorAll(".unverified li .claim-text")].map((e) => e.textContent),
      unverifiedBadges: [...c.querySelectorAll(".unverified .badge.bad")].map((e) => e.textContent),
      outcome: c.querySelector(".conflict-radar .authority-outcome")?.textContent,
      gaps: [...c.querySelectorAll(".gaps li")].map((e) => e.textContent),
      openButtons: c.querySelectorAll(".claims .link-button").length,
    };
  })()`);
  const map = await page.evaluate(`(() => {
    const nodes = [...document.querySelectorAll("#tree-map .map-node")];
    const by = (s) => nodes.filter((n) => n.classList.contains("status-" + s)).map((n) => n.dataset.node);
    return { cited: by("cited"), verified: by("verified"), deadEnd: by("dead-end"), listed: nodes.length,
      refEdges: document.querySelectorAll("#tree-map .map-ref-edge").length,
      summary: document.querySelector("#map-summary").textContent,
      timeline: document.querySelectorAll("#timeline li").length };
  })()`);
  const reply = await page.evaluate(lastBotMessage);
  const exported = await page.evaluate(`(async () => {
    const app = await import("./src/app/app.js");
    const { answerToJSON, answerToMarkdown } = await import("./src/ui/exportAnswer.js");
    return { json: answerToJSON(app.answers.latest(), app.events.currentQuestion()), markdown: answerToMarkdown(app.answers.latest(), app.sources) };
  })()`);
  fs.writeFileSync(path.join(OUT, "answer.json"), exported.json);
  fs.writeFileSync(path.join(OUT, "answer.md"), exported.markdown);
  await page.screenshot(path.join(OUT, "scenario-a.png"));

  check("A: answer card shows verified citations", card.verifiedCitations >= 4, `${card.verifiedCitations} verified`);
  check("A: the planted misquote is shown as unverified", card.unverifiedClaims.some((t) => t.includes("no limit")) && card.unverifiedBadges.some((b) => b.includes("NOT found")), card.unverifiedBadges.join("; "));
  check("A: conflict radar shows the declared one-sided claim", /one publisher claims priority/.test(card.outcome || ""), card.outcome);
  check("A: only the key points citing the conflict's sections are marked disputed", [...card.disputed].sort().join(" ") === "alder-county-food-code:s5.2 brightwater-cottage-food:s1.3", card.disputed.join(" "));
  check("A: gap is listed", card.gaps.some((g) => g.includes("Sales tax")));
  check("A: citations can open their source", card.openButtons >= 4, `${card.openButtons} buttons`);
  check("A: map marks cited sections", map.cited.length >= 4, map.cited.join(" "));
  check("A: map shows the dead end the scout opened", map.deadEnd.length >= 1, map.deadEnd.join(" "));
  check("A: map draws cross-publisher reference edges", map.refEdges >= 1, `${map.refEdges} edges`);
  check("A: retrieval trail has events", map.timeline > 10, `${map.timeline} entries`);
  check("A: navigator replied", reply.includes("answer card"), reply.slice(0, 100));
  for (const p of PUBLISHERS) {
    const got = dataRequests(p.name, before[p.name]);
    check(`A: ${p.name} served tree and section files to the frontend`,
      got.some((e) => e.path === "/ruletrail/tree.json") && got.some((e) => e.path.startsWith("/ruletrail/sections/")) && got.every((e) => e.origin === new URL(APP).origin),
      `${got.length} requests`);
  }
  const answer = JSON.parse(exported.json).answer;
  check("A: exported answer keeps the misquote unverified", answer.claims.some((c) => !c.verified && c.citations.some((x) => x.quote === PLANTED_QUOTE && x.verification === "not_found")));
  check("A: exports do not contain the key", !exported.json.includes(TEST_KEY) && !exported.markdown.includes(TEST_KEY));
  return page;
}

async function scenarioDeny(browser) {
  console.log("\nScenario B: allow none");
  const page = await openApp(browser);
  const before = Object.fromEntries(PUBLISHERS.map((p) => [p.name, readLog(p.name).length]));
  await ask(page, QUESTION);
  await clickButton(page, "Allow none");
  const reply = await page.waitFor(`(() => { const t = ${lastBotMessage}; return t.includes("could not look anything up") && t; })()`, { timeoutMs: 30000, what: "the navigator's reply" });
  await page.waitFor(turnIdle, { what: "the turn to finish" });
  check("B: navigator reports that nothing was allowed", reply.includes("did not allow"), reply.slice(0, 120));
  check("B: no rulebook data fetched from any publisher", PUBLISHERS.every((p) => dataRequests(p.name, before[p.name]).length === 0));
  check("B: no answer card", await page.evaluate(`!document.querySelector("#answer-card .answer-head")`));
  check("B: chips show every origin denied", await page.evaluate(`document.querySelectorAll("#source-chips .consent-denied").length === 3`));
}

async function scenarioEscape(browser) {
  console.log("\nScenario C: close the consent dialog with Escape");
  const page = await openApp(browser);
  const before = Object.fromEntries(PUBLISHERS.map((p) => [p.name, readLog(p.name).length]));
  await ask(page, QUESTION);
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
  const reply = await page.waitFor(`(() => { const t = ${lastBotMessage}; return t.includes("could not look anything up") && t; })()`, { timeoutMs: 30000, what: "the navigator's reply" });
  await page.waitFor(turnIdle, { what: "the turn to finish" });
  check("C: dialog closed and no consent recorded", await page.evaluate(`!document.querySelector("dialog.consent-dialog") && document.querySelectorAll("#source-chips .consent-undecided").length === 3`));
  check("C: navigator reports that access was not granted", reply.length > 0, reply.slice(0, 120));
  check("C: no rulebook data fetched from any publisher", PUBLISHERS.every((p) => dataRequests(p.name, before[p.name]).length === 0));
}

// Serve this page its own recordings/index.json and files, whatever frontend/dist ships.
async function serveRecordings(browser, page, files) {
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/recordings/*" }] });
  browser.listeners.add((message) => {
    if (message.sessionId !== page.sessionId || message.method !== "Fetch.requestPaused") return;
    const { requestId, request } = message.params;
    const name = new URL(request.url).pathname.split("/recordings/")[1];
    if (!(name in files)) { page.send("Fetch.fulfillRequest", { requestId, responseCode: 404, body: "" }); return; }
    page.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }],
      body: Buffer.from(files[name]).toString("base64") });
  });
}

async function scenarioFast(browser) {
  console.log("\nScenario D: Fast mode, allow all listed sources");
  const page = await browser.newPage();
  await serveRecordings(browser, page, { "index.json": JSON.stringify({ format: "ruletrail-recordings/1", recordings: [] }) });
  await page.goto(APP, { beforeLoad: FAST_SETUP });
  await page.waitFor(`document.querySelector("#ns-input") && !document.querySelector("#ns-send").disabled && window.__nsweb`, { what: "the assistant to load" });
  const before = readLog("router").length;
  await page.evaluate(`(() => { document.querySelector("#fast-question").value = ${JSON.stringify(QUESTION)}; document.querySelector("#fast-ask").click(); })()`);
  await page.waitFor(`document.querySelector("dialog.consent-dialog[open]")`, { what: "the consent dialog" });
  await clickButton(page, "Allow all listed");
  await page.waitFor(`document.querySelector("#answer-card .mode-note") && !document.querySelector("#fast-ask").disabled`, { timeoutMs: 60000, what: "the Fast mode answer" });
  const card = await page.evaluate(`({ note: document.querySelector("#answer-card .mode-note").textContent,
    verified: document.querySelectorAll("#answer-card .claims .citation.is-verified").length,
    unverified: document.querySelectorAll("#answer-card .unverified li").length,
    cited: document.querySelectorAll("#tree-map .map-node.status-cited").length })`);
  const steps = readLog("router").slice(before).map((e) => e.agent);
  check("D: Fast mode shows verified citations", card.verified >= 4, `${card.verified} verified`);
  check("D: the planted misquote stays unverified after one repair", card.unverified === 1 && steps.join(" ") === "fast_pick fast_write fast_repair", steps.join(" "));
  check("D: the answer says how it was made", card.note.includes("3 model calls"), card.note);
  check("D: map marks cited sections", card.cited >= 4, `${card.cited}`);
  const extras = await page.evaluate(`({ replay: !document.querySelector("#replay").hidden, save: !!document.querySelector("#answer-card .save-recording") })`);
  check("D: no replay button while recordings/index.json lists none", !extras.replay);
  check("D: the scripted router's answer offers no Save as recording", !extras.save);
  return page;
}

async function scenarioReplay(browser) {
  console.log("\nScenario E: replay a recorded run (test fixture), with no model key");
  const fixture = fs.readFileSync(path.join(ROOT, "scripts/e2e/fixtures", FIXTURE_FILE), "utf8");
  const index = JSON.stringify({ format: "ruletrail-recordings/1", recordings: [{ file: FIXTURE_FILE, title: "Test fixture", model: "test fixture", date: "2026-01-01" }] });
  const page = await browser.newPage();
  // Serve the fixture to this page only; it is never copied into frontend/dist.
  await serveRecordings(browser, page, { "index.json": index, [FIXTURE_FILE]: fixture });
  // No key in this tab: a judge without a model key.
  await page.goto(APP, { beforeLoad: `localStorage.setItem("ruletrail-mode", "fast");` });
  await page.waitFor(`document.querySelectorAll("#fast-examples button").length > 0 && !document.querySelector("#replay").hidden`, { what: "the replay button" });
  check("E: the replay button shows when the index lists a recording", true);
  const routerBefore = readLog("router").length;
  const readsBefore = PUBLISHERS.reduce((n, p) => n + dataRequests(p.name).length, 0);
  await page.evaluate(`document.querySelector("#replay-recorded").click()`);
  await page.waitFor(`document.querySelector("dialog.consent-dialog[open]")`, { what: "the re-verify consent dialog" });
  const label = await page.evaluate(`document.querySelector("#answer-card .recording-label")?.textContent || ""`);
  check("E: the recorded answer is labelled before anything is re-checked", /Recorded run · TEST FIXTURE: scripted test router, not a model · \d{4}-\d{2}-\d{2} · not generated now/.test(label), label);
  await clickButton(page, "Allow all listed");
  await page.waitFor(`/Re-verified/.test(document.querySelector("#answer-card .reverify-status")?.textContent || "")`, { timeoutMs: 30000, what: "re-verification" });
  const card = await page.evaluate(`({ now: document.querySelectorAll("#answer-card .badge.reverify-now").length,
    changed: document.querySelectorAll("#answer-card .badge.reverify-changed").length,
    stillNot: document.querySelectorAll("#answer-card .badge.reverify-still_not").length,
    pending: document.querySelectorAll("#answer-card .badge.reverify-pending").length,
    save: !!document.querySelector("#answer-card .save-recording"),
    label: !!document.querySelector("#answer-card .recording-label"),
    notice: document.querySelector("#answer-card .notice")?.textContent || "",
    cited: document.querySelectorAll("#tree-map .map-node.status-cited").length })`);
  check("E: every unchanged quote is re-verified now", card.now >= 6 && card.pending === 0, `${card.now} re-verified`);
  check("E: the altered quote is reported as changed since recording", card.changed === 1, `${card.changed}`);
  check("E: the planted misquote is still not found", card.stillNot === 1, `${card.stillNot}`);
  check("E: the label stays and no Save as recording is offered", card.label && !card.save);
  check("E: the not-legal-advice notice stays on the answer", /not legal advice/.test(card.notice));
  check("E: map marks the re-read sections", card.cited >= 4, `${card.cited}`);
  const reads = PUBLISHERS.reduce((n, p) => n + dataRequests(p.name).length, 0) - readsBefore;
  check("E: cited sections were read again from the live publishers", reads > 0, `${reads} requests`);
  check("E: no model was called", readLog("router").length === routerBefore);
  await page.screenshot(path.join(OUT, "scenario-e.png"));
  return page;
}

function keyChecks() {
  console.log("\nKey and credential checks (server logs)");
  const router = readLog("router");
  check("router: every model request carried the test key", router.length > 0 && router.every((e) => e.key_matches), `${router.length} requests`);
  check("router: every model request came from the frontend page", router.every((e) => e.origin === new URL(APP).origin));
  const agents = new Set(router.map((e) => e.agent));
  check("router: all four agents ran", ["navigator", "source_scout", "section_reader", "answer_writer"].every((a) => agents.has(a)), [...agents].join(", "));
  for (const p of PUBLISHERS) {
    const entries = readLog(p.name);
    check(`${p.name}: no Authorization header received`, entries.every((e) => !e.authorization_sent), `${entries.length} requests`);
    check(`${p.name}: no cookie received`, entries.every((e) => e.cookie_names.length === 0));
  }
  const leaked = fs.readdirSync(OUT).filter((f) => !f.endsWith(".png") && fs.readFileSync(path.join(OUT, f), "utf8").includes(TEST_KEY));
  check("no log or export file contains the key", leaked.length === 0, leaked.join(", "));
}

// ------------------------------------------------------------------ main

async function main() {
  prerequisites();
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of [...SITES.map((s) => s.name), "router"]) fs.writeFileSync(logFile(name), "");
  for (const site of SITES) {
    start("scripts/serve_static.mjs", [site.dir, "--port", String(site.port), "--host", site.host, "--log", logFile(site.name)]);
  }
  start("scripts/e2e/scripted_router.mjs", ["--port", "8099", "--key", TEST_KEY, "--log", logFile("router")]);
  await Promise.all([APP, ...PUBLISHERS.map((p) => `${p.origin}/index.html`), `${ROUTER}/models`].map(waitForUrl));

  const browser = await Browser.launch({ headless: !HEADED });
  const pages = [];
  try {
    for (const scenario of [scenarioAllow, scenarioDeny, scenarioEscape, scenarioFast, scenarioReplay]) {
      try {
        const page = await scenario(browser);
        if (page) pages.push(page);
      } catch (error) {
        check(`${scenario.name} completed`, false, error.message);
      }
    }
    keyChecks();
    for (const page of pages) {
      const errors = page.errors.filter((e) => e && !/favicon/.test(e));
      check("no uncaught errors on the page", errors.length === 0, errors.slice(0, 3).join(" | "));
    }
  } finally {
    await browser.close();
    for (const child of children) child.kill();
  }
  const failed = checks.filter((c) => !c.ok);
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify({ when: new Date().toISOString(), question: QUESTION, router: "scripted test router (not a model)", checks }, null, 2));
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed. Report, logs, exports and screenshot: ${OUT}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  for (const child of children) child.kill();
  process.exit(1);
});

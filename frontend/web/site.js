// RuleTrail page: boots the reference runtime (unchanged, in runtime/) and connects
// RuleTrail's UI to the shared state in src/app/app.js.
// Based on the agentify-website template's site.js (Apache-2.0); see vendor/.
import { answers, broker, consent, events, session, sources } from "./src/app/app.js";
import { openConsentDialog } from "./src/ui/consentDialog.js";
import { renderAnswerCard, renderNoAnswer, renderWorking } from "./src/ui/answerCard.js";
import { renderTimeline } from "./src/ui/timeline.js";
import { deriveSteps, renderHowStrip } from "./src/ui/howStrip.js";
import { answerToJSON, answerToMarkdown, download } from "./src/ui/exportAnswer.js";
import { renderLegend, renderTreeMap } from "./src/visualization/treeMap.js";
import { el } from "./src/ui/dom.js";
import { createModelClient } from "./src/fast/modelClient.js";
import { CONSENT_REASON, modeNote, runFast } from "./src/fast/pipeline.js";
import { readModelSettings } from "./src/fast/settings.js";
import { canSaveAsRecording, parseRecording, recordingInfo, recordingLabel, replayChoices, replayEvents, withRecording } from "./src/replay/recording.js";
import { reverifyRecording } from "./src/replay/reverify.js";

const GREETING = "Ask about selling food at markets in the fictional Commonwealth of Brightwater. I read only the sections I need from each publisher you allow, and every quote is checked.";

const ui = {
  replayPosition: null, // null = live
  frame: 0,
  questionStart: null, // first event of the current question
  pending: false, // a question is being worked on and has no answer yet
  mode: "fast",
  fastBusy: false,
  stage: "", // what Fast mode is doing, shown on the working card
  fullMap: false, // the map shows only the branches that were used, unless asked
  highlight: [], // "source:section" keys of the key point under the pointer or focus
};
const MODE_KEY = "ruletrail-mode";
const notes = new WeakMap(); // Fast mode answer -> the line shown under it
const madeWith = new WeakMap(); // live answer -> {model, router_host, recorded_at, mode}, for "Save as recording"
const replay = { answer: null, label: "", status: "" }; // the recorded run on show, if any

// ---------------------------------------------------------------- announcements

// #assistant-status is the page's one polite live region. It carries milestones only
// (consent decided, answer ready), never the per-event trail, so screen readers are not
// flooded while the agents work.
function announce(...parts) {
  document.querySelector("#assistant-status").replaceChildren(...parts);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const labelOf = (id) => sources.find((s) => s.id === id)?.label || id;

// ---------------------------------------------------------------- rendering

function questionEvents() {
  return events.currentQuestion();
}

// What the trail calls a section: "State §4.3 · Sales at Markets and Events".
const names = {
  source: labelOf,
  node(sourceId, nodeId) {
    const source = sources.find((s) => s.id === sourceId);
    const title = session.indexes.get(sourceId)?.nodes.get(nodeId)?.node.title;
    const level = source ? `${source.level[0].toUpperCase()}${source.level.slice(1)}` : sourceId;
    return `${level} §${String(nodeId).replace(/^s/, "")}${title ? ` · ${title}` : ""}`;
  },
};

function applyHighlight() {
  for (const node of document.querySelectorAll("#tree-map .map-node")) {
    node.classList.toggle("is-highlighted", ui.highlight.includes(node.dataset.node));
  }
}

function renderAll() {
  ui.frame = 0;
  const all = questionEvents();
  // Before the first question the page shows only the question bar and the publishers.
  document.body.dataset.state = all.length || answers.latest() ? "active" : "empty";
  if (all[0] && all[0] !== ui.questionStart) { ui.questionStart = all[0]; ui.pending = true; }
  if (ui.pending) {
    renderWorking(document.querySelector("#answer-card"), {
      question: all.find((e) => e.type === "question_started")?.question,
      read: all.filter((e) => e.type === "hash_verified").length,
      checked: all.filter((e) => e.type === "quote_checked").length,
      stage: ui.fastBusy ? ui.stage : "" });
  }
  const shown = ui.replayPosition === null ? all : all.slice(0, ui.replayPosition);
  const { summary } = renderTreeMap(document.querySelector("#tree-map"),
    { sources, indexes: session.indexes, events: shown, textContainer: document.querySelector("#map-text"), compact: !ui.fullMap });
  document.querySelector("#map-summary").textContent = summary;
  applyHighlight();
  const allowed = new Set(all.filter((e) => e.type === "source_approved").map((e) => e.source));
  const sectionTotal = [...allowed].reduce((n, id) => n + (session.indexes.get(id)?.nodes.size || 0), 0);
  renderHowStrip(document.querySelector("#how-strip"), deriveSteps(shown, { sectionTotal }));
  document.querySelector("#trail-count").textContent = String(all.length);
  renderTimeline(document.querySelector("#timeline"), all, { position: ui.replayPosition, names, onSeek: (p) => { ui.replayPosition = p; renderAll(); } });
  renderSourceChips();
}

function scheduleRender() {
  if (!ui.frame) ui.frame = requestAnimationFrame(renderAll);
}

// When the runtime's turn ends and no answer came, say so instead of "Working" forever.
function turnEnded() {
  if (!ui.pending || ui.fastBusy) return;
  ui.pending = false;
  const all = questionEvents();
  const approved = all.some((e) => e.type === "source_approved");
  const denied = all.some((e) => e.type === "source_denied");
  const reason = approved
    ? "The agents stopped before showing an answer (often a slow or rate-limited AI model). Ask again: sections already read are reused, so the second try is shorter."
    : denied
      ? "No publisher was allowed, so nothing was read and there is nothing to answer from. Ask again to choose publishers."
      : "No publisher was contacted: the consent request was closed without a decision. Ask again when you are ready to choose.";
  // The chat sits in a closed drawer, so its last reply (a clarifying question, an error) is shown here.
  const reply = document.querySelector("#ns-msgs")?.querySelectorAll(".ns-msg.bot");
  renderNoAnswer(document.querySelector("#answer-card"), { question: all.find((e) => e.type === "question_started")?.question, reason,
    onRetry: askAgain, reply: reply?.length ? reply[reply.length - 1].textContent.trim().slice(0, 600) : "" });
  announce(`No answer. ${reason}`);
}

const agentsWorking = () => document.querySelector(".ns-inputbar")?.dataset.turnActive === "true";

// Ask in the mode selected now. In Agent mode the question goes through the runtime's own
// chat input and Send button, as if the visitor typed it there.
function askAgain(question) {
  if (ui.mode === "fast") { askFast(question); return; }
  const input = document.querySelector("#ns-input");
  const send = document.querySelector("#ns-send");
  if (!input || !send || agentsWorking()) return;
  input.value = question;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  send.click();
}

function watchTurns() {
  const bar = document.querySelector(".ns-inputbar");
  if (!bar) return;
  new MutationObserver(() => {
    const active = bar.dataset.turnActive === "true";
    if (!ui.fastBusy) document.querySelector("#fast-ask").disabled = active;
    if (!active) turnEnded();
  }).observe(bar, { attributes: true, attributeFilter: ["data-turn-active"] });
}

function renderSourceChips() {
  const list = document.querySelector("#source-chips");
  // Only offer to forget decisions when there is something to forget.
  document.querySelector("#forget-consent").hidden = !sources.some((s) => consent.status(new URL(s.base_url).origin) !== "undecided");
  const word = { approved: ["✓", "allowed"], denied: ["✗", "denied"], undecided: ["○", "not asked yet"] };
  list.replaceChildren(...sources.map((s) => {
    const origin = new URL(s.base_url).origin;
    const status = consent.status(origin);
    const [icon, text] = word[status] || ["", status];
    return el("li", { class: `chip consent-${status}`, style: `--source:${s.color}`, title: `${s.level} · ${origin}` },
      el("span", { class: "dot", "aria-hidden": "true" }), el("span", { class: "chip-name", text: s.label }), " ",
      el("span", { class: "chip-status" }, el("span", { "aria-hidden": "true", text: `${icon} ` }), text));
  }));
}

function openSource(citation) {
  const source = sources.find((s) => s.id === citation.source);
  if (!source || !consent.isApproved(new URL(source.base_url).origin)) return;
  const file = citation.source_file || "index.html";
  // Browsers' PDF viewers honour #page=N. Markdown sources open the rendered rulebook page.
  const target = file.endsWith(".pdf") && citation.pages
    ? new URL(`${file}#page=${citation.pages[0]}`, source.base_url)
    : new URL(`index.html#sec-${encodeURIComponent(citation.section_id)}`, source.base_url);
  window.open(target.href, "_blank", "noopener,noreferrer");
}

function exportAnswer(kind) {
  const answer = answers.latest();
  if (!answer) return;
  if (kind === "json") download("ruletrail-answer.json", answerToJSON(answer, questionEvents()), "application/json");
  else if (kind === "recording" && canSaveAsRecording(answer, madeWith.get(answer))) {
    const info = madeWith.get(answer);
    download(`ruletrail-recording-${info.recorded_at.slice(0, 10)}.json`, withRecording(answerToJSON(answer, questionEvents()), info), "application/json");
  }
  else if (kind === "markdown") download("ruletrail-answer.md", answerToMarkdown(answer, sources), "text/markdown");
  else window.print();
}

function showAnswer(answer) {
  if (answer) ui.pending = false;
  const recorded = answer && answer === replay.answer;
  if (answer && !recorded && !madeWith.has(answer) && ui.mode === "agent") noteAgentModel(answer);
  renderAnswerCard(document.querySelector("#answer-card"), answer,
    { sources, onOpenSource: openSource, onExport: exportAnswer, note: answer ? notes.get(answer) : "",
      recording: recorded ? { label: replay.label, status: replay.status } : null,
      canSave: !recorded && canSaveAsRecording(answer, madeWith.get(answer)) });
  if (!answer || recorded) return;
  const verified = answer.claims.filter((c) => c.verified).length;
  const unverified = answer.claims.length - verified;
  // Announce without moving focus (the visitor may still be reading the chat), and give a
  // link: on narrow screens the answer is far below the chat input.
  announce(`Answer ready: ${plural(verified, "verified claim", "verified claims")}, ${unverified} not verified, `
    + `${plural(answer.conflicts.length, "conflict", "conflicts")}. `,
    el("a", { href: "#answer-heading", text: "Go to the answer" }));
}

// ---------------------------------------------------------------- Fast mode

async function sameOriginJson(path) {
  const response = await fetch(new URL(path, import.meta.url), { credentials: "omit" });
  if (!response.ok) throw new Error(`${path} answered HTTP ${response.status}`);
  return response.json();
}

function showNoAnswer(question, reason) {
  renderAll(); // apply pending events first, so a queued redraw cannot bring back "Working"
  ui.pending = false;
  renderNoAnswer(document.querySelector("#answer-card"), { question, reason, onRetry: askAgain });
  announce(`No answer. ${reason}`);
}

function setBusy(busy) {
  ui.fastBusy = busy;
  document.querySelector("#fast-ask").disabled = busy;
  for (const input of document.querySelectorAll("#mode-switch input, #fast-examples button, #replay button")) input.disabled = busy;
}

async function askFast(question) {
  if (ui.fastBusy || agentsWorking()) return;
  setBusy(true);
  try {
    document.body.dataset.state = "active";
    // The runtime's own readers of the saved settings and its schema validator.
    const [byok, { validateData }, manifest, network] = await Promise.all([
      import("./runtime/byok.js"), import("./runtime/actions.js"),
      sameOriginJson("./agent-manifest.json"), sameOriginJson("./ruletrail.network.json")]);
    const settings = readModelSettings({ byok, manifest, network, publisherOrigins: sources.map((s) => new URL(s.base_url).origin) });
    if (!settings.ok) { showNoAnswer(question, settings.reason); return; }
    ui.replayPosition = null;
    ui.stage = "Waiting for your permission to contact the publishers.";
    const outcome = await runFast({
      question, sources, session, events, answers, validate: validateData,
      client: createModelClient(settings),
      askConsent: (args) => openConsentDialog({ args: { ...args, reason: CONSENT_REASON }, sources, consent, reasonLabel: "Why: " }),
      // Progress counts update the card only; screen readers hear each new step once.
      onStage: (message, { quiet = false } = {}) => { ui.stage = message; if (!quiet) announce(message); scheduleRender(); },
    });
    if (!outcome.answered) { showNoAnswer(question, outcome.reason); return; }
    // A repair that changed nothing still counts, so set the line from the final numbers.
    notes.set(answers.latest(), modeNote(outcome.stats));
    madeWith.set(answers.latest(), recordingInfo({ model: settings.model, router: settings.router, mode: "fast" }));
    renderAll();
    showAnswer(answers.latest());
  } catch (error) {
    console.error("Fast mode failed", error);
    showNoAnswer(question, `Fast mode stopped: ${error.message}`);
  } finally {
    setBusy(false);
  }
}

// Agent mode answers come from the runtime; note the model it used, for "Save as recording".
async function noteAgentModel(answer) {
  try {
    const [byok, manifest, network] = await Promise.all([import("./runtime/byok.js"), sameOriginJson("./agent-manifest.json"), sameOriginJson("./ruletrail.network.json")]);
    const settings = readModelSettings({ byok, manifest, network, publisherOrigins: sources.map((s) => new URL(s.base_url).origin) });
    if (!settings.ok || madeWith.has(answer)) return;
    madeWith.set(answer, recordingInfo({ model: settings.model, router: settings.router, mode: "agent" }));
    if (answers.latest() === answer) showAnswer(answer);
  } catch (error) {
    console.error("Could not read the model settings", error);
  }
}

// ---------------------------------------------------------------- recorded runs

// A real run, saved with "Save as recording": its events are replayed through the trail,
// map and strip, its answer is shown with a fixed label, and then every cited section is
// read again from the live publishers (with consent) and every quote re-checked.
async function loadRecording(file) {
  if (ui.fastBusy || agentsWorking()) return;
  setBusy(true);
  try {
    document.body.dataset.state = "active";
    // A replay needs no key: close the settings panel the runtime opens for a missing key,
    // so the recorded answer is in view.
    const settingsPanel = document.querySelector(".model-settings");
    if (settingsPanel) settingsPanel.open = false;
    const { answer, events: recorded, recording } = parseRecording(await sameOriginJson(`./recordings/${file}`));
    ui.replayPosition = null;
    document.querySelector("#fast-question").value = answer.question || "";
    session.startQuestion(answer.question || "Recorded question");
    replayEvents(events, recorded);
    renderAll(); // draws the replayed question, then the answer replaces "Working"
    const pending = { ...answer,
      claims: answer.claims.map((c) => ({ ...c, citations: c.citations.map((x) => ({ ...x, reverify: "pending" })) })),
      conflicts: answer.conflicts.map((c) => ({ ...c, a: { ...c.a, reverify: "pending" }, b: { ...c.b, reverify: "pending" } })) };
    replay.answer = pending;
    replay.label = recordingLabel(recording);
    replay.status = "Re-verifying: RuleTrail will ask before reading the cited sections again from each publisher.";
    answers.add(pending);
    announce(`${replay.label}. Re-verifying against the live publishers.`);
    const result = await reverifyRecording({ answer, session, events, sources,
      askConsent: (args) => openConsentDialog({ args, sources, consent, reasonLabel: "Why: " }) });
    const all = [...result.claims.flatMap((c) => c.citations), ...result.conflicts.flatMap((c) => [c.a, c.b])];
    const count = (mark) => all.filter((c) => c.reverify === mark).length;
    replay.status = result.reverification.status === "reverified"
      ? `Re-verified against the live publishers just now: ${count("now")} quotes found again, ${count("changed")} changed since recording.${result.reverification.reason ? ` ${result.reverification.reason}` : ""}`
      : `Not re-verified: ${result.reverification.reason} The recorded checks are shown as they were.`;
    replay.answer = result;
    answers.add(result);
    announce(replay.status);
  } catch (error) {
    console.error("The recording could not be loaded", error);
    showNoAnswer(document.querySelector("#fast-question").value, `The recording could not be loaded: ${error.message}`);
  } finally {
    setBusy(false);
  }
}

async function offerRecordings() {
  let index;
  try { index = await sameOriginJson("./recordings/index.json"); } catch { return; }
  const { show, single, list } = replayChoices(index);
  const box = document.querySelector("#replay");
  if (!show) return;
  const button = document.querySelector("#replay-recorded");
  const menu = document.querySelector("#recordings-list");
  menu.replaceChildren(...list.map((r) => el("li", {}, el("button", { type: "button",
    text: `${r.title || r.question || r.file} · ${r.model || "model not recorded"} · ${String(r.date || "").slice(0, 10)}`,
    onclick: () => { menu.hidden = true; button.setAttribute("aria-expanded", "false"); loadRecording(r.file); } }))));
  button.addEventListener("click", () => {
    if (single) { loadRecording(single.file); return; }
    menu.hidden = !menu.hidden;
    button.setAttribute("aria-expanded", String(!menu.hidden));
  });
  if (!single) button.setAttribute("aria-expanded", "false");
  box.hidden = false;
}

function setMode(mode) {
  ui.mode = mode === "agent" ? "agent" : "fast";
  document.querySelector(".question-bar").classList.toggle("mode-fast", ui.mode === "fast");
  document.querySelector(`#mode-switch input[value="${ui.mode}"]`).checked = true;
  try { localStorage.setItem(MODE_KEY, ui.mode); } catch {}
}

async function startFastMode() {
  let saved = "";
  try { saved = localStorage.getItem(MODE_KEY) || ""; } catch {}
  setMode(saved);
  document.querySelector("#mode-switch").addEventListener("change", (event) => {
    if (agentsWorking() || ui.fastBusy) { setMode(ui.mode); return; }
    setMode(event.target.value);
  });
  const input = document.querySelector("#fast-question");
  document.querySelector("#fast-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value.trim().length >= 3) askAgain(input.value.trim());
  });
  try {
    const { metadata } = await sameOriginJson("./ruletrail.network.json");
    document.querySelector("#fast-examples").replaceChildren(...metadata.sample_queries.slice(0, 3).map((q) =>
      el("li", {}, el("button", { type: "button", text: q, onclick: () => { input.value = q; askAgain(q); } }))));
  } catch (error) {
    console.error("Example questions could not be loaded", error);
  }
}

// ---------------------------------------------------------------- runtime hooks

// Confirmation for irreversible actions. RuleTrail's only one is request_source_access,
// which gets the per-origin consent dialog. Anything else gets the runtime's dialog.
async function review(items) {
  const pageOrigin = new URL(document.URL).origin;
  if (items.length === 1 && items[0].origin === pageOrigin && items[0].action === "request_source_access") {
    const args = items[0].arguments;
    // The question starts here, before the dialog, so the trail and the answer panel
    // follow it even if the visitor closes the dialog without deciding. With no question
    // in progress (first ask, or Ask again after No answer) it always starts afresh; a
    // repeated request within one turn keeps the current question.
    if (args.question) {
      if (ui.pending) session.ensureQuestion(args.question);
      else session.startQuestion(args.question);
    }
    const choice = await openConsentDialog({ args, sources, consent });
    if (choice === null) return false; // Escape: cancelled, nothing recorded
    broker.decide(args, choice.approved, choice.denied);
    announce([choice.approved.length ? `Allowed: ${choice.approved.map(labelOf).join(", ")}.` : "",
      choice.denied.length ? `Denied: ${choice.denied.map(labelOf).join(", ")}.` : ""].filter(Boolean).join(" "));
    return true;
  }
  if (items.some((i) => i.action === "request_source_access")) {
    throw new Error("Source access must be requested on its own, so the visitor can review each origin.");
  }
  return Mount.defaultReview(items);
}

async function partnerConsent(info) {
  const answer = Mount.defaultConsent(info);
  // The runtime shows its card in the chat, which is in the Agent details drawer: open it.
  document.querySelector("#agent-drawer").open = true;
  const cards = document.querySelectorAll("#ns-msgs .ns-consent");
  const card = cards[cards.length - 1];
  const title = card?.querySelector(".ns-consent-title");
  if (title) {
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    title.tabIndex = -1;
    title.focus();
  }
  const decision = await answer;
  events.add(decision === "decline" ? "partner_declined" : "partner_allowed", { peer: info?.peerOrigin || info?.host || "" });
  return decision;
}

// Marks for the official conformance check (data-agent-check): the runtime's own agent
// chat and its AI model settings. The Fast mode question bar is not marked: the check
// must drive the published agent network. Re-applied if the runtime redraws a control.
const CHECK_MARKS = [["#ns-input", "input"], ["#ns-send", "send"], ["#ns-key", "key"], ["#ns-apply", "key-save"]];
function markAgentControls() {
  const root = document.querySelector("#agent-app");
  const apply = () => {
    for (const [selector, role] of CHECK_MARKS) {
      const node = root.querySelector(selector);
      if (node && node.dataset.agentCheck !== role) node.dataset.agentCheck = role;
    }
  };
  apply();
  new MutationObserver(apply).observe(root, { childList: true, subtree: true });
}

const Mount = {
  defaultReview: null,
  defaultConsent: null,
  async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", { originUrl: siteBase, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href });
      Mount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = review;
      Mount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = partnerConsent;
      const engine = booted.engine;
      const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
      status.textContent = needsKey ? "Add your AI provider key in AI model settings to start." : "Ready.";
      if (!needsKey) {
        const first = document.querySelector("#ns-msgs .ns-msg.bot");
        if (first) first.textContent = GREETING;
      }
      return engine;
    } catch (error) {
      // The publishers do not depend on RuleTrail: link them so the visitor still has a way in.
      status.replaceChildren("The assistant could not load. The rulebooks can still be read directly on the publishers' sites: ",
        ...sources.flatMap((s, i) => [i ? ", " : "", el("a", { href: s.base_url, rel: "noopener", text: s.label })]), ".");
      console.error("RuleTrail runtime failed to start", error);
      return null;
    }
  },
};

// ---------------------------------------------------------------- start

events.onEvent(scheduleRender);
consent.onChange(scheduleRender);
answers.onAnswer(showAnswer);
document.querySelector("#forget-consent")?.addEventListener("click", () => {
  consent.forgetAll();
  announce("Consent decisions cleared. RuleTrail will ask again before contacting any publisher.");
});
renderLegend(document.querySelector("#map-legend"));
document.querySelector("#map-toggle").addEventListener("click", (event) => {
  ui.fullMap = !ui.fullMap;
  event.currentTarget.setAttribute("aria-pressed", String(ui.fullMap));
  event.currentTarget.textContent = ui.fullMap ? "Show used branches only" : "Show full map";
  renderAll();
});
// A key point under the pointer or focus lights up its sections on the map ...
const answerCard = document.querySelector("#answer-card");
const highlightFrom = (event) => {
  ui.highlight = (event.target.closest?.("[data-cite]")?.dataset.cite || "").split(" ").filter(Boolean);
  applyHighlight();
};
for (const type of ["mouseover", "focusin"]) answerCard.addEventListener(type, highlightFrom);
for (const type of ["mouseleave", "focusout"]) answerCard.addEventListener(type, () => { ui.highlight = []; applyHighlight(); });
// ... and clicking a section on the map goes to the key point that cites it.
document.querySelector("#tree-map").addEventListener("click", (event) => {
  const key = event.target.closest?.(".map-node")?.dataset.node;
  const claim = key && answerCard.querySelector(`[data-cite~=${JSON.stringify(key)}]`);
  if (!claim) return;
  claim.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  claim.focus({ preventScroll: true });
});
showAnswer(null);
renderAll();
window.addEventListener("resize", scheduleRender);
startFastMode();
offerRecordings();
await Mount.start();
markAgentControls();
watchTurns();

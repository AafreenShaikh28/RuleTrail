// RuleTrail page: boots the reference runtime (unchanged, in runtime/) and connects
// RuleTrail's UI to the shared state in src/app/app.js.
// Based on the agentify-website template's site.js (Apache-2.0); see vendor/.
import { answers, broker, consent, events, session, sources } from "./src/app/app.js";
import { openConsentDialog } from "./src/ui/consentDialog.js";
import { renderAnswerCard } from "./src/ui/answerCard.js";
import { renderTimeline } from "./src/ui/timeline.js";
import { answerToJSON, answerToMarkdown, download } from "./src/ui/exportAnswer.js";
import { renderTreeMap } from "./src/visualization/treeMap.js";
import { el } from "./src/ui/dom.js";

const GREETING = "Ask about selling food at markets in the fictional Commonwealth of Brightwater. I read only the sections I need from each publisher you allow, and every quote is checked.";

const ui = {
  replayPosition: null, // null = live
  frame: 0,
};

// ---------------------------------------------------------------- rendering

function questionEvents() {
  return events.currentQuestion();
}

function renderAll() {
  ui.frame = 0;
  const all = questionEvents();
  const shown = ui.replayPosition === null ? all : all.slice(0, ui.replayPosition);
  const { summary } = renderTreeMap(document.querySelector("#tree-map"), { sources, indexes: session.indexes, events: shown });
  document.querySelector("#map-summary").textContent = summary;
  renderTimeline(document.querySelector("#timeline"), all, { position: ui.replayPosition, onSeek: (p) => { ui.replayPosition = p; renderAll(); } });
  renderSourceChips();
}

function scheduleRender() {
  if (!ui.frame) ui.frame = requestAnimationFrame(renderAll);
}

function renderSourceChips() {
  const list = document.querySelector("#source-chips");
  list.replaceChildren(...sources.map((s) => {
    const origin = new URL(s.base_url).origin;
    const status = consent.status(origin);
    return el("li", { class: `chip consent-${status}`, style: `--source:${s.color}`, title: origin },
      el("span", { class: "chip-level", text: s.level }), " ", s.label, " ", el("span", { class: "chip-status", text: status }));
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
  else if (kind === "markdown") download("ruletrail-answer.md", answerToMarkdown(answer, sources), "text/markdown");
  else window.print();
}

function showAnswer(answer) {
  renderAnswerCard(document.querySelector("#answer-card"), answer, { sources, onOpenSource: openSource, onExport: exportAnswer });
}

// ---------------------------------------------------------------- runtime hooks

// Confirmation for irreversible actions. RuleTrail's only one is request_source_access,
// which gets the per-origin consent dialog. Anything else gets the runtime's dialog.
async function review(items) {
  const pageOrigin = new URL(document.URL).origin;
  if (items.length === 1 && items[0].origin === pageOrigin && items[0].action === "request_source_access") {
    const args = items[0].arguments;
    const choice = await openConsentDialog({ args, sources, consent });
    if (choice === null) return false; // Escape: cancelled, nothing recorded
    broker.decide(args, choice.approved, choice.denied);
    return true;
  }
  if (items.some((i) => i.action === "request_source_access")) {
    throw new Error("Source access must be requested on its own, so the visitor can review each origin.");
  }
  return Mount.defaultReview(items);
}

async function partnerConsent(info) {
  const answer = Mount.defaultConsent(info);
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
      status.textContent = "The assistant could not load. The rulebook publishers can still be read directly from their sites.";
      console.error("RuleTrail runtime failed to start", error);
      return null;
    }
  },
};

// ---------------------------------------------------------------- start

events.onEvent(scheduleRender);
consent.onChange(scheduleRender);
answers.onAnswer(showAnswer);
document.querySelector("#forget-consent")?.addEventListener("click", () => consent.forgetAll());
showAnswer(null);
renderAll();
window.addEventListener("resize", scheduleRender);
await Mount.start();

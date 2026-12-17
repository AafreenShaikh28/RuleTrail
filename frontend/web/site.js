// RuleTrail page: boots the reference runtime (unchanged, in runtime/) and connects
// RuleTrail's UI to the shared state in src/app/app.js.
// Based on the agentify-website template's site.js (Apache-2.0); see vendor/.
import { answers, broker, consent, events, session, sources } from "./src/app/app.js";
import { openConsentDialog } from "./src/ui/consentDialog.js";
import { renderAnswerCard, renderNoAnswer, renderWorking } from "./src/ui/answerCard.js";
import { renderTimeline } from "./src/ui/timeline.js";
import { answerToJSON, answerToMarkdown, download } from "./src/ui/exportAnswer.js";
import { renderLegend, renderTreeMap } from "./src/visualization/treeMap.js";
import { el } from "./src/ui/dom.js";

const GREETING = "Ask about selling food at markets in the fictional Commonwealth of Brightwater. I read only the sections I need from each publisher you allow, and every quote is checked.";

const ui = {
  replayPosition: null, // null = live
  frame: 0,
  questionStart: null, // first event of the current question
  pending: false, // a question is being worked on and has no answer yet
};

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

function renderAll() {
  ui.frame = 0;
  const all = questionEvents();
  if (all[0] && all[0] !== ui.questionStart) { ui.questionStart = all[0]; ui.pending = true; }
  if (ui.pending) {
    renderWorking(document.querySelector("#answer-card"), {
      question: all.find((e) => e.type === "question_started")?.question,
      read: all.filter((e) => e.type === "hash_verified").length,
      checked: all.filter((e) => e.type === "quote_checked").length });
  }
  const shown = ui.replayPosition === null ? all : all.slice(0, ui.replayPosition);
  const { summary } = renderTreeMap(document.querySelector("#tree-map"),
    { sources, indexes: session.indexes, events: shown, textContainer: document.querySelector("#map-text") });
  document.querySelector("#map-summary").textContent = summary;
  renderTimeline(document.querySelector("#timeline"), all, { position: ui.replayPosition, onSeek: (p) => { ui.replayPosition = p; renderAll(); } });
  renderSourceChips();
}

function scheduleRender() {
  if (!ui.frame) ui.frame = requestAnimationFrame(renderAll);
}

// When the runtime's turn ends and no answer came, say so instead of "Working" forever.
function turnEnded() {
  if (!ui.pending) return;
  ui.pending = false;
  const all = questionEvents();
  const approved = all.some((e) => e.type === "source_approved");
  const denied = all.some((e) => e.type === "source_denied");
  const reason = approved
    ? "The agents stopped before showing an answer (often a slow or rate-limited AI model). Ask again: sections already read are reused, so the second try is shorter."
    : denied
      ? "No publisher was allowed, so nothing was read and there is nothing to answer from. Ask again to choose publishers."
      : "No publisher was contacted: the consent request was closed without a decision. Ask again when you are ready to choose.";
  renderNoAnswer(document.querySelector("#answer-card"), { question: all.find((e) => e.type === "question_started")?.question, reason, onRetry: askAgain });
  announce(`No answer. ${reason}`);
}

// Resend a question through the runtime's own chat input, as if the visitor typed it.
function askAgain(question) {
  const input = document.querySelector("#ns-input");
  const send = document.querySelector("#ns-send");
  if (!input || !send || document.querySelector(".ns-inputbar")?.dataset.turnActive === "true") return;
  input.value = question;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  send.click();
  input.focus();
}

function watchTurns() {
  const bar = document.querySelector(".ns-inputbar");
  if (!bar) return;
  new MutationObserver(() => { if (bar.dataset.turnActive === "false") turnEnded(); })
    .observe(bar, { attributes: true, attributeFilter: ["data-turn-active"] });
}

function renderSourceChips() {
  const list = document.querySelector("#source-chips");
  // Only offer to forget decisions when there is something to forget.
  document.querySelector("#forget-consent").hidden = !sources.some((s) => consent.status(new URL(s.base_url).origin) !== "undecided");
  list.replaceChildren(...sources.map((s) => {
    const origin = new URL(s.base_url).origin;
    const status = consent.status(origin);
    return el("li", { class: `chip consent-${status}`, style: `--source:${s.color}`, title: origin },
      el("span", { class: "swatch", "aria-hidden": "true" }),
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
  if (answer) ui.pending = false;
  renderAnswerCard(document.querySelector("#answer-card"), answer, { sources, onOpenSource: openSource, onExport: exportAnswer });
  if (!answer) return;
  const verified = answer.claims.filter((c) => c.verified).length;
  const unverified = answer.claims.length - verified;
  // Announce without moving focus (the visitor may still be reading the chat), and give a
  // link: on narrow screens the answer is far below the chat input.
  announce(`Answer ready: ${plural(verified, "verified claim", "verified claims")}, ${unverified} not verified, `
    + `${plural(answer.conflicts.length, "conflict", "conflicts")}. `,
    el("a", { href: "#answer-heading", text: "Go to the answer" }));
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
showAnswer(null);
renderAll();
window.addEventListener("resize", scheduleRender);
await Mount.start();
watchTurns();

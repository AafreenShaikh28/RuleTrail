// The answer card, answer first: verdict, conflict callout, key points, what was not
// verified, gaps. Everything shown comes from the answer object built by submit_answer,
// which re-verified every quote in code. Badges never come from the model's own wording.
import { el } from "./dom.js";
import { disputesOf } from "../verification/disputed.js";

const STATUS_TEXT = { answered: "Answered", partial: "Partly answered", not_found: "Not found in the sources", needs_clarification: "Needs clarification" };
const VERIFICATION_TEXT = {
  exact: "Exact quote", normalized: "Quote matches (spacing or quote marks differ)",
  not_found: "Quote NOT found in the section", invalid: "Invalid quote", section_not_read: "Section was not read",
};
const OUTCOME_TEXT = {
  mutual_declaration: "Resolved: both publishers declare which governs",
  self_deference: "Resolved: one publisher declares it defers",
  one_sided_claim: "Unresolved: one publisher claims priority, the other does not agree",
  contradicting_claims: "Unresolved: the publishers' declarations contradict each other",
  no_declaration: "Unresolved: neither publisher declares which governs",
  error: "Could not evaluate",
};

function sourceLabel(sources, id) {
  return sources.find((s) => s.id === id)?.label || id;
}

// Authority explanations are generated text that names publishers by id; show the
// publishers' own labels instead, as everywhere else in the card.
function withLabels(text, sources) {
  return sources.reduce((out, s) => out.split(s.id).join(s.label), text || "");
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const NOTICE = "Synthetic demo rulebooks for a fictional jurisdiction. Not real law, not legal advice.";
const STATUS_ICON = { answered: "✓", partial: "◐", not_found: "○", needs_clarification: "?" };

// "State §3.1": the publisher's level and the section number, as used on every key point.
function shortName(sources, citation) {
  const level = sources.find((s) => s.id === citation.source)?.level || citation.source;
  return `${level[0].toUpperCase()}${level.slice(1)} §${citation.section_id.replace(/^s/, "")}`;
}
const colourOf = (sources, id) => {
  const colour = sources.find((s) => s.id === id)?.color;
  return colour ? `--source:${colour}` : null;
};
const pagesOf = (citation) => (citation.pages
  ? (citation.pages[0] === citation.pages[1] ? `p. ${citation.pages[0]}` : `pp. ${citation.pages[0]}–${citation.pages[1]}`)
  : "web page, no page numbers");

// The summary's first sentence is the headline; the rest follows as body text.
export function splitSummary(summary) {
  const text = String(summary || "").trim();
  const match = text.match(/^([\s\S]+?[.!?])\s+(\S[\s\S]*)$/);
  return match && match[1].length >= 20 ? { headline: match[1], rest: match[2] } : { headline: text, rest: "" };
}

let quoteIds = 0;

// Recorded runs: what re-checking each citation against the live publisher found.
const REVERIFY_TEXT = {
  pending: ["…", "re-verifying now", "pending"], now: ["✓", "re-verified now", "ok"],
  changed: ["✗", "changed since recording", "bad"], still_not: ["✗", "re-checked now: still not found", "bad"],
  not: ["○", "not re-verified", "neutral"],
};
function reverifyMark(citation) {
  const entry = REVERIFY_TEXT[citation.reverify];
  if (!entry) return null;
  const [icon, word, tone] = entry;
  return el("span", { class: `badge reverify reverify-${citation.reverify} ${tone}` }, el("span", { "aria-hidden": "true", text: `${icon} ` }), word);
}

function citationView(citation, { sources, hidden = false, id = null, mark = true }) {
  // Only a checked quote is typeset as a quote. An unverified one is the model's claim
  // about the publisher's text, so it is labelled as such and shown without quote marks.
  return el("figure", { class: `citation ${citation.verified ? "is-verified" : "is-unverified"}`, hidden, id },
    citation.verified ? null : el("p", { class: "claimed-label", text: "The model's claimed quote (not in the publisher's text):" }),
    el("blockquote", { class: citation.verified ? null : "claimed", text: citation.quote }),
    el("figcaption", {},
      el("span", { class: `badge ${citation.verified ? "ok" : "bad"}` },
        el("span", { "aria-hidden": "true", text: citation.verified ? "✓ " : "✗ " }), VERIFICATION_TEXT[citation.verification] || citation.verification),
      mark && reverifyMark(citation) ? [" ", reverifyMark(citation)] : null,
      " ", el("span", { class: "cite-source", text: sourceLabel(sources, citation.source) }),
      ` · §${citation.section_id.replace(/^s/, "")}${citation.title ? ` ${citation.title}` : ""} · ${pagesOf(citation)}`));
}

// One verified citation: a muted line with the source and a button that reveals the quote.
function citationLine(citation, { sources, onOpenSource }) {
  const id = `quote-${++quoteIds}`;
  const figure = citationView(citation, { sources, hidden: true, id, mark: false }); // the line above carries the mark
  const toggle = el("button", { type: "button", class: "quote-toggle", "aria-expanded": "false", "aria-controls": id, text: "Show quote",
    onclick: () => {
      const open = figure.hidden;
      figure.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Hide quote" : "Show quote";
    } });
  return [
    el("p", { class: "claim-meta" },
      el("span", { class: "ok-mark", "aria-hidden": "true", text: "✓ " }),
      el("span", { text: `${shortName(sources, citation)} · ${(VERIFICATION_TEXT[citation.verification] || citation.verification).toLowerCase()}${citation.reverify ? " when recorded" : ""}` }),
      reverifyMark(citation) ? [" · ", reverifyMark(citation)] : null,
      onOpenSource ? [" · ", el("button", { type: "button", class: "link-button", onclick: () => onOpenSource(citation), text: "Open source" })] : null,
      " · ", toggle),
    figure,
  ];
}

// Shown on a key point that cites one side of an unresolved conflict. The quote is real,
// but another publisher says otherwise, so the point must not read as settled.
function disputedMark(claim, conflicts) {
  if (!disputesOf(claim, conflicts).length) return null;
  return el("p", { class: "claim-disputed" },
    el("a", { class: "badge warn", href: "#conflicts" }, el("span", { "aria-hidden": "true", text: "! " }), "Disputed: see conflict"),
    " Cites a section that another publisher's rule disagrees with.");
}

// What one publisher declares about priority, for the line under its provision.
function declarationLine(authority, sourceId, sources) {
  const own = (authority.declarations || []).filter((d) => d.declared_by === sourceId);
  if (!own.length) return `${sourceLabel(sources, sourceId)} declares nothing about priority here.`;
  return own.map((d) => `Declares it ${d.type === "overrides" ? "overrides" : "defers to"} ${sourceLabel(sources, d.target_publisher)} on "${d.topic}"${d.effective_from ? ` (from ${d.effective_from})` : ""}.`).join(" ");
}

function provisionView(citation, authority, sources, onOpenSource) {
  const source = sources.find((s) => s.id === citation.source);
  return el("div", { class: "provision", style: colourOf(sources, citation.source) },
    el("p", { class: "provision-head" },
      el("strong", { text: shortName(sources, citation) }), ` · ${citation.title || sourceLabel(sources, citation.source)}`),
    el("p", { class: "provision-source", text: source?.label || citation.source }),
    el("blockquote", { class: `provision-quote${citation.verified ? "" : " claimed"}`, text: citation.quote }),
    el("p", { class: "provision-meta" },
      el("span", { class: `badge ${citation.verified ? "ok" : "bad"}` },
        el("span", { "aria-hidden": "true", text: citation.verified ? "✓ " : "✗ " }), VERIFICATION_TEXT[citation.verification] || citation.verification),
      reverifyMark(citation) ? [" ", reverifyMark(citation)] : null,
      citation.verified && onOpenSource ? [" ", el("button", { type: "button", class: "link-button", onclick: () => onOpenSource(citation), text: "Open source" })] : null),
    el("p", { class: "provision-declares", text: declarationLine(authority, citation.source, sources) }));
}

function conflictView(conflict, sources, onOpenSource) {
  const a = conflict.authority;
  // The outcome comes first, so the reader knows whether it is settled before reading both quotes.
  return el("article", { class: `conflict ${a.resolved ? "resolved" : "unresolved"}` },
    el("h4", { text: conflict.topic }),
    el("p", { class: "authority-outcome" },
      el("span", { class: `badge ${a.resolved ? "ok" : "warn"}` }, el("span", { "aria-hidden": "true", text: a.resolved ? "✓ " : "! " }), OUTCOME_TEXT[a.outcome] || a.outcome)),
    el("div", { class: "provisions" },
      provisionView(conflict.a, a, sources, onOpenSource),
      provisionView(conflict.b, a, sources, onOpenSource)),
    el("p", { class: "authority-explanation", text: withLabels(a.explanation, sources) }),
    el("p", { class: "fine-print", text: "Declarations are what each publisher states about itself. RuleTrail does not establish which rule legally governs." }));
}

// While the agents work on a question that has no answer yet. Replaces any earlier
// answer, so a previous question's answer is never shown as if it were this one's.
// (Its header is not .answer-head: that class marks a real answer.)
export function renderWorking(container, { question, read, checked, stage }) {
  container.replaceChildren(
    el("header", { class: "working-head" },
      el("span", { class: "badge working" }, el("span", { "aria-hidden": "true", text: "● " }), "Working"),
      question ? el("p", { class: "answer-question", text: question }) : null),
    el("p", { class: "empty", text: `${plural(read, "section", "sections")} read and hash verified, ${plural(checked, "quote", "quotes")} checked so far. ${stage || "The answer appears here when the agents finish; the steps below show each one."}` }));
}

// The turn ended without an answer (consent denied or postponed, or the agents stopped).
// onRetry, when given, adds "Ask again": it resends the same question. Indexes and
// sections already read are reused, so a retry costs fewer model tokens than the first try.
// reply: the assistant's last chat message, shown because the chat sits in a closed drawer.
export function renderNoAnswer(container, { question, reason, onRetry, reply }) {
  container.replaceChildren(
    el("header", { class: "working-head" },
      el("span", { class: "badge neutral" }, el("span", { "aria-hidden": "true", text: "○ " }), "No answer"),
      question ? el("p", { class: "answer-question", text: question }) : null),
    el("p", { class: "empty", text: reason }),
    reply ? el("div", { class: "assistant-reply" }, el("p", { class: "summary-label", text: "The assistant said:" }), el("p", { text: reply })) : null,
    question && onRetry ? el("p", { class: "retry" },
      el("button", { type: "button", onclick: () => onRetry(question), text: "Ask again" })) : null);
}

// Before the first question: what RuleTrail reads from, and how.
function renderEmpty(container, sources) {
  container.replaceChildren(el("div", { class: "empty-state" },
    el("p", { class: "lede", text: "RuleTrail answers a question from rulebooks that independent sites publish. It asks before contacting each publisher, reads only the sections it needs, and checks every quote against the publisher's own text." }),
    el("ul", { class: "publisher-cards", "aria-label": "The publishers RuleTrail can read" }, sources.map((s) => el("li", { class: "publisher-card", style: colourOf(sources, s.id) },
      el("h3", { text: s.label }),
      el("p", { class: "publisher-level", text: s.level }),
      el("p", { text: s.description })))),
    el("p", { class: "notice", text: NOTICE })));
}

// recording: for a recorded run, the fixed label ("Recorded run · model · date · not
// generated now") and how re-verification went. It cannot be dismissed.
export function renderAnswerCard(container, answer, { sources, onOpenSource, onExport, note, recording = null, canSave = false }) {
  if (!answer) {
    renderEmpty(container, sources);
    return;
  }
  const verified = answer.claims.filter((c) => c.verified);
  const unverified = answer.claims.filter((c) => !c.verified);
  const unresolved = answer.conflicts.filter((c) => !c.authority?.resolved).length;
  const disputed = verified.filter((c) => disputesOf(c, answer.conflicts).length).length;
  const { headline, rest } = splitSummary(answer.summary);
  // Three counts at a glance, each a link to its section when there is one.
  const tile = (tone, icon, word, count, href) => el("li", { class: `count-tile tile-${count ? tone : "none"}` },
    el(count ? "a" : "span", { href: count ? href : null },
      el("span", { class: "tile-count" }, el("span", { "aria-hidden": "true", text: `${icon} ` }), String(count)),
      el("span", { class: "tile-word", text: word })));
  const keys = (claim) => [...new Set(claim.citations.map((c) => `${c.source}:${c.section_id}`))].join(" ");

  container.replaceChildren(
    el("header", { class: "answer-head verdict" },
      recording ? el("p", { class: "recording-label" }, el("span", { "aria-hidden": "true", text: "⏵ " }), recording.label) : null,
      recording?.status ? el("p", { class: "reverify-status", text: recording.status }) : null,
      el("p", { class: "verdict-meta" },
        el("span", { class: `badge status-${answer.status}` }, el("span", { "aria-hidden": "true", text: `${STATUS_ICON[answer.status] || "•"} ` }), STATUS_TEXT[answer.status] || answer.status),
        note ? [" · ", el("span", { class: "mode-note", text: note })] : null),
      el("p", { class: "answer-question", text: answer.question || "" }),
      el("p", { class: "summary-label", text: answer.evidence_only
        ? "Written by RuleTrail, not a model. Each key point is a section that was read, with its opening words checked."
        : "Model-written summary. Only the key points marked ✓ verified are backed by checked quotes." }),
      el("p", { class: `verdict-headline${headline.length > 80 ? " long" : ""}`, text: headline }),
      rest ? el("p", { class: "answer-summary", text: rest }) : null,
      el("ul", { class: "count-tiles", "aria-label": "Summary of this answer" },
        tile("ok", "✓", "Verified", verified.length, "#claims-verified"),
        tile("bad", "✗", "Not verified", unverified.length, "#claims-unverified"),
        tile("warn", "!", unresolved ? `Conflicts (${unresolved} unresolved)` : "Conflicts", answer.conflicts.length, "#conflicts")),
      el("p", { class: "notice", text: NOTICE })),
    answer.conflicts.length ? el("section", { class: "conflict-radar", "aria-labelledby": "conflicts" },
      el("h3", { id: "conflicts" }, el("span", { "aria-hidden": "true", text: "! " }),
        answer.conflicts.length === 1 ? "Where the rulebooks disagree" : `Where the rulebooks disagree (${answer.conflicts.length})`),
      answer.conflicts.map((c) => conflictView(c, sources, onOpenSource))) : null,
    el("section", { class: "key-points", "aria-labelledby": "claims-verified" },
      el("h3", { id: "claims-verified", text: `Key points (${verified.length} verified${disputed ? `, ${disputed} disputed` : ""})` }),
      verified.length
        ? el("ol", { class: "claims" }, verified.map((c) => el("li", { class: "key-point", tabindex: "-1", "data-cite": keys(c), style: colourOf(sources, c.citations[0]?.source) },
          el("p", { class: "claim-text", text: c.text }),
          disputedMark(c, answer.conflicts),
          c.citations.flatMap((cit) => citationLine(cit, { sources, onOpenSource })))))
        : el("p", { class: "empty", text: "No claim could be verified." })),
    // Always open: unverified claims stay visible (they cannot be collapsed away).
    unverified.length ? el("section", { class: "unverified", "aria-labelledby": "claims-unverified" },
      el("h3", { id: "claims-unverified" }, el("span", { "aria-hidden": "true", text: "✗ " }), `Not verified (${unverified.length}): not supported by a checked quote`),
      el("ol", { class: "claims" }, unverified.map((c) => el("li", { class: "key-point", "data-cite": keys(c), tabindex: "-1", style: colourOf(sources, c.citations[0]?.source) }, el("p", { class: "claim-text", text: c.text }),
        c.citations.map((cit) => citationView(cit, { sources })))))) : null,
    answer.gaps.length ? el("section", { class: "gaps", "aria-labelledby": "gaps" }, el("h3", { id: "gaps", text: "Not answered by these sources" }),
      el("ul", {}, answer.gaps.map((g) => el("li", { text: g })))) : null,
    el("footer", { class: "answer-foot" },
      el("p", { class: "foot-meta", text: `${plural(answer.sections_read.length, "section", "sections")} read (budget ${answer.budget.limit}). ${NOTICE}` }),
      onExport ? el("div", { class: "foot-actions" },
        el("button", { type: "button", onclick: () => onExport("json"), text: "Export JSON" }),
        canSave ? el("button", { type: "button", class: "save-recording", onclick: () => onExport("recording"), text: "Save as recording" }) : null,
        el("button", { type: "button", onclick: () => onExport("markdown"), text: "Export Markdown" }),
        el("button", { type: "button", onclick: () => onExport("print"), text: "Print / PDF" })) : null),
  );
}

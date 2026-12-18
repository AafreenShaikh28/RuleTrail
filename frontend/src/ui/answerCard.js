// The verified answer card and the conflict radar. Everything shown here comes from
// the answer object built by submit_answer, which re-verified every quote in code.
// Badges never come from the model's own wording.
import { el } from "./dom.js";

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

function citationView(citation, { sources, onOpenSource }) {
  const pages = citation.pages ? (citation.pages[0] === citation.pages[1] ? `p. ${citation.pages[0]}` : `pp. ${citation.pages[0]}–${citation.pages[1]}`) : "web page, no page numbers";
  // Only a checked quote is typeset as a quote. An unverified one is the model's claim
  // about the publisher's text, so it is labelled as such and shown without quote marks.
  return el("figure", { class: `citation ${citation.verified ? "is-verified" : "is-unverified"}` },
    citation.verified ? null : el("p", { class: "claimed-label", text: "The model's claimed quote (not in the publisher's text):" }),
    el("blockquote", { class: citation.verified ? null : "claimed", text: citation.quote }),
    el("figcaption", {},
      el("span", { class: `badge ${citation.verified ? "ok" : "bad"}`, text: VERIFICATION_TEXT[citation.verification] || citation.verification }),
      " ", el("span", { class: "cite-source", text: sourceLabel(sources, citation.source) }),
      ` · §${citation.section_id.replace(/^s/, "")}${citation.title ? ` ${citation.title}` : ""} · ${pages}`,
      citation.verified && onOpenSource
        ? el("button", { type: "button", class: "link-button", onclick: () => onOpenSource(citation), text: "Open source" })
        : null));
}

function provisionView(side, citation, sources, onOpenSource) {
  const source = sources.find((s) => s.id === citation.source);
  return el("div", { class: "provision", style: source ? `--source:${source.color}` : null },
    el("div", { class: "provision-head" },
      el("span", { class: "provision-name" }, el("span", { class: "swatch", "aria-hidden": "true" }),
        el("strong", { text: `${side}: ${sourceLabel(sources, citation.source)}` })),
      el("span", { class: "provision-level", text: source?.level || "" })),
    citationView(citation, { sources, onOpenSource }),
    citation.document ? el("p", { class: "provision-doc", text: `From ${citation.document}` }) : null);
}

function conflictView(conflict, sources, onOpenSource) {
  const a = conflict.authority;
  // The outcome comes first, so the reader knows whether it is settled before reading both quotes.
  return el("section", { class: `conflict ${a.resolved ? "resolved" : "unresolved"}` },
    el("h4", { text: conflict.topic }),
    el("p", { class: "authority-outcome" }, el("span", { class: `badge ${a.resolved ? "ok" : "warn"}`, text: OUTCOME_TEXT[a.outcome] || a.outcome })),
    el("div", { class: "provisions" },
      provisionView("A", conflict.a, sources, onOpenSource),
      provisionView("B", conflict.b, sources, onOpenSource)),
    el("p", { class: "authority-explanation", text: withLabels(a.explanation, sources) }),
    a.declarations?.length
      ? el("ul", { class: "declarations" }, a.declarations.map((d) => el("li", {
        text: `${sourceLabel(sources, d.declared_by)} declares it ${d.type === "overrides" ? "overrides" : "defers to"} ${sourceLabel(sources, d.target_publisher)} on "${d.topic}"${d.effective_from ? ` (from ${d.effective_from})` : ""}.` })))
      : null,
    el("p", { class: "fine-print", text: "Declarations are what each publisher states about itself. RuleTrail does not establish which rule legally governs." }));
}

// While the agents work on a question that has no answer yet. Replaces any earlier
// answer, so a previous question's answer is never shown as if it were this one's.
// (Its header is not .answer-head: that class marks a real answer.)
export function renderWorking(container, { question, read, checked, stage }) {
  container.replaceChildren(
    el("header", { class: "working-head" },
      el("span", { class: "badge working", text: "Working" }),
      question ? el("p", { class: "answer-question", text: question }) : null),
    el("p", { class: "empty", text: `${plural(read, "section", "sections")} read and hash verified, ${plural(checked, "quote", "quotes")} checked so far. ${stage || "The answer appears here when the agents finish; the map shows each step."}` }));
}

// The turn ended without an answer (consent denied or postponed, or the agents stopped).
// onRetry, when given, adds "Ask again": it resends the same question. Indexes and
// sections already read are reused, so a retry costs fewer model tokens than the first try.
export function renderNoAnswer(container, { question, reason, onRetry }) {
  container.replaceChildren(
    el("header", { class: "working-head" },
      el("span", { class: "badge neutral", text: "No answer" }),
      question ? el("p", { class: "answer-question", text: question }) : null),
    el("p", { class: "empty", text: reason }),
    question && onRetry ? el("p", { class: "retry" },
      el("button", { type: "button", class: "primary", onclick: () => onRetry(question), text: "Ask again" })) : null);
}

export function renderAnswerCard(container, answer, { sources, onOpenSource, onExport, note }) {
  if (!answer) {
    container.replaceChildren(el("p", { class: "empty", text: "Ask a question. The answer appears here, with every quote checked against the publisher's text." }));
    return;
  }
  const verified = answer.claims.filter((c) => c.verified);
  const unverified = answer.claims.filter((c) => !c.verified);
  const unresolved = answer.conflicts.filter((c) => !c.authority?.resolved).length;
  // At-a-glance tally, each part a link to its section.
  const tally = [
    [`${verified.length} verified`, "#claims-verified", "ok"],
    unverified.length ? [`${unverified.length} not verified`, "#claims-unverified", "bad"] : null,
    answer.conflicts.length ? [`${plural(answer.conflicts.length, "conflict", "conflicts")}${unresolved ? ` (${unresolved} unresolved)` : ""}`, "#conflicts", unresolved ? "warn" : "ok"] : null,
    answer.gaps.length ? [plural(answer.gaps.length, "gap", "gaps"), "#gaps", "neutral"] : null,
  ].filter(Boolean);
  container.replaceChildren(
    el("header", { class: "answer-head" },
      el("span", { class: `badge status-${answer.status}`, text: STATUS_TEXT[answer.status] || answer.status }),
      el("p", { class: "answer-question", text: answer.question || "" }),
      el("ul", { class: "tally", "aria-label": "Summary of this answer" },
        tally.map(([text, href, tone]) => el("li", {}, el("a", { href, class: `tally-${tone}`, text }))))),
    el("p", { class: "summary-label", text: answer.evidence_only
      ? "Written by RuleTrail, not a model. Each item below is a section that was read, with its opening words checked."
      : "Model-written summary. Only the claims below marked verified are backed by checked quotes." }),
    el("p", { class: "answer-summary", text: answer.summary }),
    el("h3", { id: "claims-verified", text: `Verified claims (${verified.length})` }),
    verified.length ? el("ol", { class: "claims" }, verified.map((c) => el("li", {}, el("p", { class: "claim-text", text: c.text }),
      c.citations.map((cit) => citationView(cit, { sources, onOpenSource }))))) : el("p", { class: "empty", text: "No claim could be verified." }),
    // Always open: unverified claims stay visible (they cannot be collapsed away).
    unverified.length ? el("section", { class: "unverified", "aria-labelledby": "claims-unverified" },
      el("h3", { id: "claims-unverified", text: `Not verified (${unverified.length}): not supported by a checked quote` }),
      el("ol", {}, unverified.map((c) => el("li", {}, el("p", { class: "claim-text", text: c.text }),
        c.citations.map((cit) => citationView(cit, { sources })))))) : null,
    answer.conflicts.length ? el("section", { class: "conflict-radar", "aria-labelledby": "conflicts" },
      el("h3", { id: "conflicts", text: `Conflict radar (${answer.conflicts.length})` }),
      answer.conflicts.map((c) => conflictView(c, sources, onOpenSource))) : null,
    answer.gaps.length ? el("section", { class: "gaps", "aria-labelledby": "gaps" }, el("h3", { id: "gaps", text: "Not answered by these sources" }),
      el("ul", {}, answer.gaps.map((g) => el("li", { text: g })))) : null,
    el("footer", { class: "answer-foot" },
      note ? el("p", { class: "mode-note", text: note }) : null,
      el("p", { class: "foot-meta", text: `${plural(answer.sections_read.length, "section", "sections")} read (budget ${answer.budget.limit}). Synthetic demo rulebooks for a fictional jurisdiction; not legal advice.` }),
      onExport ? el("div", { class: "foot-actions" },
        el("button", { type: "button", onclick: () => onExport("json"), text: "Export JSON" }),
        el("button", { type: "button", onclick: () => onExport("markdown"), text: "Export Markdown" }),
        el("button", { type: "button", onclick: () => onExport("print"), text: "Print / PDF" })) : null),
  );
}

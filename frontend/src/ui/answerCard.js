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

function citationView(citation, { sources, onOpenSource }) {
  const pages = citation.pages ? (citation.pages[0] === citation.pages[1] ? `p. ${citation.pages[0]}` : `pp. ${citation.pages[0]}–${citation.pages[1]}`) : "no page numbers (Markdown source)";
  return el("figure", { class: `citation ${citation.verified ? "is-verified" : "is-unverified"}` },
    el("blockquote", { text: citation.verified ? citation.quote : citation.quote }),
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
    el("div", { class: "provision-head" }, el("strong", { text: `${side}: ${sourceLabel(sources, citation.source)}` }),
      el("span", { class: "provision-level", text: source?.level || "" })),
    citationView(citation, { sources, onOpenSource }),
    citation.document ? el("p", { class: "provision-doc", text: `From ${citation.document}` }) : null);
}

function conflictView(conflict, sources, onOpenSource) {
  const a = conflict.authority;
  return el("section", { class: `conflict ${a.resolved ? "resolved" : "unresolved"}` },
    el("h4", { text: conflict.topic }),
    el("div", { class: "provisions" },
      provisionView("A", conflict.a, sources, onOpenSource),
      provisionView("B", conflict.b, sources, onOpenSource)),
    el("p", { class: "authority-outcome" }, el("span", { class: `badge ${a.resolved ? "ok" : "warn"}`, text: OUTCOME_TEXT[a.outcome] || a.outcome })),
    el("p", { class: "authority-explanation", text: a.explanation }),
    a.declarations?.length
      ? el("ul", { class: "declarations" }, a.declarations.map((d) => el("li", {
        text: `${d.declared_by} declares it ${d.type === "overrides" ? "overrides" : "defers to"} ${d.target_publisher} on "${d.topic}"${d.effective_from ? ` (from ${d.effective_from})` : ""}.` })))
      : null,
    el("p", { class: "fine-print", text: "Declarations are what each publisher states about itself. RuleTrail does not establish which rule legally governs." }));
}

export function renderAnswerCard(container, answer, { sources, onOpenSource, onExport }) {
  if (!answer) {
    container.replaceChildren(el("p", { class: "empty", text: "Ask a question. The verified answer appears here, with every quote checked against the publisher's text." }));
    return;
  }
  const verified = answer.claims.filter((c) => c.verified);
  const unverified = answer.claims.filter((c) => !c.verified);
  container.replaceChildren(
    el("header", { class: "answer-head" },
      el("span", { class: `badge status-${answer.status}`, text: STATUS_TEXT[answer.status] || answer.status }),
      el("p", { class: "answer-question", text: answer.question || "" })),
    el("p", { class: "answer-summary", text: answer.summary }),
    el("p", { class: "fine-print", text: "Model-written summary. Only the claims below marked verified are backed by checked quotes." }),
    el("h3", { text: `Verified claims (${verified.length})` }),
    verified.length ? el("ol", { class: "claims" }, verified.map((c) => el("li", {}, el("p", { class: "claim-text", text: c.text }),
      c.citations.map((cit) => citationView(cit, { sources, onOpenSource }))))) : el("p", { class: "empty", text: "No claim could be verified." }),
    unverified.length ? el("details", { class: "unverified", open: true },
      el("summary", { text: `Not verified (${unverified.length}) — not supported by a checked quote` }),
      el("ol", {}, unverified.map((c) => el("li", {}, el("p", { class: "claim-text", text: c.text }),
        c.citations.map((cit) => citationView(cit, { sources })))))) : null,
    answer.conflicts.length ? el("section", { class: "conflict-radar", "aria-label": "Conflict radar" },
      el("h3", { text: `Conflict radar (${answer.conflicts.length})` }),
      answer.conflicts.map((c) => conflictView(c, sources, onOpenSource))) : null,
    answer.gaps.length ? el("section", { class: "gaps" }, el("h3", { text: "Not answered by these sources" }),
      el("ul", {}, answer.gaps.map((g) => el("li", { text: g })))) : null,
    el("footer", { class: "answer-foot" },
      el("span", { text: `${answer.sections_read.length} sections read (budget ${answer.budget.limit}).` }),
      onExport ? el("button", { type: "button", onclick: () => onExport("json"), text: "Export JSON" }) : null,
      onExport ? el("button", { type: "button", onclick: () => onExport("markdown"), text: "Export Markdown" }) : null,
      onExport ? el("button", { type: "button", onclick: () => onExport("print"), text: "Print / PDF" }) : null),
  );
}

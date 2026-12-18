// "How we got this": five steps derived from the recorded events of one question.
// Pure derivation (deriveSteps) plus a renderer, so the strip can be tested without a page.
import { el } from "./dom.js";

const OK_QUOTES = new Set(["exact", "normalized"]);
const ICON = { done: "✓", active: "●", failed: "✗", pending: "○" };
const STATE_WORD = { done: "done", active: "in progress", failed: "failed", pending: "not started" };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// sectionTotal: sections in the indexes of the allowed sources (for "7 of 77").
export function deriveSteps(events, { sectionTotal = 0 } = {}) {
  const keys = (types) => new Set(events.filter((e) => types.includes(e.type)).map((e) => (e.node ? `${e.source}:${e.node}` : e.source)));
  const approved = keys(["source_approved"]), denied = keys(["source_denied"]);
  const indexed = keys(["index_fetched", "index_reused"]), indexFailed = keys(["index_failed"]);
  const read = keys(["hash_verified", "section_reused"]), hashFailed = keys(["hash_failed"]);
  const selected = keys(["section_selected"]);
  // Quote checks of the last answer shown (a repair checks again; only its result counts).
  let current = { ok: 0, total: 0 }, last = null;
  for (const e of events) {
    if (e.type === "quote_checked") { current.total += 1; if (OK_QUOTES.has(e.status)) current.ok += 1; }
    if (e.type === "answer_submitted") { last = current; current = { ok: 0, total: 0 }; }
  }
  const quotes = current.total ? current : last || current;
  const answered = events.some((e) => e.type === "answer_submitted");

  const steps = [
    { id: "allow", name: "Sources allowed", started: approved.size + denied.size > 0, failed: denied.size > 0 && !approved.size,
      detail: approved.size ? `${approved.size} allowed${denied.size ? `, ${denied.size} denied` : ""}` : denied.size ? "none allowed" : "" },
    { id: "outlines", name: "Outlines read", started: indexed.size + indexFailed.size > 0, failed: indexFailed.size > 0 && !indexed.size,
      detail: indexed.size || indexFailed.size ? `${indexed.size} of ${approved.size || indexed.size}` : "",
      problem: indexFailed.size ? `${indexFailed.size} failed` : "" },
    { id: "sections", name: "Sections read", started: selected.size + read.size + hashFailed.size > 0, failed: false,
      detail: selected.size + read.size ? `${read.size} of ${sectionTotal || "?"}` : "" },
    { id: "hashes", name: "Hashes checked", started: read.size + hashFailed.size > 0, failed: hashFailed.size > 0 && !read.size,
      detail: read.size + hashFailed.size ? `${read.size} matched` : "", problem: hashFailed.size ? `${hashFailed.size} failed` : "" },
    { id: "quotes", name: "Quotes checked", started: quotes.total > 0, failed: quotes.total > 0 && quotes.ok === 0,
      detail: quotes.total ? `${quotes.ok} of ${plural(quotes.total, "quote", "quotes")} found` : "",
      problem: quotes.total > quotes.ok ? `${quotes.total - quotes.ok} not found` : "" },
  ];
  return steps.map((step, i) => {
    const next = steps[i + 1];
    const complete = step.started && (answered || (next && next.started));
    const state = step.failed ? "failed" : complete ? "done" : step.started ? "active" : "pending";
    return { id: step.id, name: step.name, detail: step.detail, problem: step.problem || "", state };
  });
}

export function renderHowStrip(list, steps) {
  list.replaceChildren(...steps.map((step) => el("li", { class: `step step-${step.state}`, "aria-current": step.state === "active" ? "step" : null },
    el("span", { class: "step-icon", "aria-hidden": "true", text: ICON[step.state] }),
    el("span", { class: "step-body" },
      el("span", { class: "step-name", text: step.name }),
      // The state is always given in words: visibly when it failed, otherwise for screen readers.
      step.state === "failed" ? el("span", { class: "step-word", text: " failed" }) : el("span", { class: "visually-hidden", text: ` (${STATE_WORD[step.state]})` }),
      step.detail ? el("span", { class: "step-detail", text: step.detail }) : null,
      step.problem ? el("span", { class: "step-problem" }, el("span", { "aria-hidden": "true", text: "✗ " }), step.problem) : null))));
}

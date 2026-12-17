// Retrieval replay: a slider over the recorded events of the current question.
// Moving it re-draws the map from the first k events; nothing is re-generated.
import { el } from "./dom.js";

export function describeEvent(e) {
  const where = e.node ? ` ${e.source}:${e.node}` : e.source ? ` ${e.source}` : "";
  switch (e.type) {
    case "question_started": return `Question: ${e.question}`;
    case "source_approved": return `Visitor allowed ${e.origin}`;
    case "source_denied": return `Visitor denied ${e.origin}`;
    case "budget_set": return `Read budget set to ${e.limit} sections`;
    case "fetched": return `Fetched ${new URL(e.url).pathname} from ${e.origin} (${e.bytes} bytes, ${e.ms} ms)`;
    case "fetch_failed": return `Fetch failed: ${e.url} — ${e.reason}`;
    case "fetch_blocked": return `Blocked (no consent): ${e.origin}`;
    case "index_fetched": return `Index loaded:${where} (${e.sections} sections)`;
    case "index_reused": return `Index reused:${where}`;
    case "index_failed": return `Index failed:${where} — ${e.reason}`;
    case "node_inspected": return `Opened${where} → ${e.children.length ? e.children.join(", ") : "no subsections"}`;
    case "section_selected": return `Selected${where} (${e.reason})`;
    case "section_reused": return `Already read${where}`;
    case "hash_verified": return `Hash verified${where}`;
    case "hash_failed": return `HASH MISMATCH${where} — text withheld`;
    case "section_failed": return `Section unavailable${where} — ${e.reason}`;
    case "budget_exhausted": return `Budget used up; not read:${where}`;
    case "ref_followed": return `Followed ${e.ref}${where} → ${e.target_source}:${e.target_node}`;
    case "ref_needs_consent": return `Reference ${e.ref}${where} needs consent for ${e.target_source}`;
    case "ref_unresolved": return `Reference ${e.ref}${where} is unresolved`;
    case "quote_checked": return `Quote check${where}: ${e.status}`;
    case "authority_applied": return `Authority${where} vs ${e.other_source}:${e.other_node}: ${e.outcome}`;
    case "answer_submitted": return `Answer shown: ${e.verified} verified, ${e.unverified} unverified claims, ${e.conflicts} conflicts`;
    default: return e.type;
  }
}

export function renderTimeline(container, events, { position, onSeek }) {
  const total = events.length;
  const at = position === null ? total : Math.min(position, total);
  const slider = el("input", { type: "range", min: "0", max: String(total), value: String(at), "aria-label": "Replay position",
    oninput: (event) => onSeek(Number(event.target.value) === total ? null : Number(event.target.value)) });
  container.replaceChildren(
    el("div", { class: "timeline-controls" },
      el("label", { class: "timeline-label" }, "Replay ", slider),
      el("span", { class: "timeline-pos", text: `${at} / ${total} events${position === null ? " (live)" : ""}` }),
      position !== null ? el("button", { type: "button", onclick: () => onSeek(null), text: "Back to live" }) : null),
    el("ol", { class: "event-list", "aria-live": "polite" },
      events.map((e, i) => el("li", { class: `event event-${e.type}${i < at ? "" : " future"}` },
        el("span", { class: "event-t", text: `${(e.t / 1000).toFixed(1)}s` }), " ", describeEvent(e)))),
  );
}

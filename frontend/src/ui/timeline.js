// Retrieval replay: a slider over the recorded events of the current question.
// Moving it re-draws the map from the first k events; nothing is re-generated.
import { el } from "./dom.js";

// names turns ids into what a reader recognizes ("State §4.3 · Sales at Markets and
// Events"); without it, the raw ids are shown.
const RAW_NAMES = { source: (id) => id, node: (source, id) => `${source}:${id}` };

export function describeEvent(e, names = RAW_NAMES) {
  const where = e.node ? ` ${names.node(e.source, e.node)}` : e.source ? ` ${names.source(e.source)}` : "";
  switch (e.type) {
    case "question_started": return `Question: ${e.question}`;
    case "source_approved": return `Visitor allowed${where} (${e.origin})`;
    case "source_denied": return `Visitor denied${where} (${e.origin})`;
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
    case "hash_failed": return `Integrity check failed${where}: text did not match the publisher's hash, withheld`;
    case "section_failed": return `Section unavailable${where} — ${e.reason}`;
    case "budget_exhausted": return `Budget used up; not read:${where}`;
    case "ref_followed": return `Followed ${e.ref}${where} → ${names.node(e.target_source, e.target_node)}`;
    case "ref_needs_consent": return `Reference ${e.ref}${where} needs consent for ${names.source(e.target_source)}`;
    case "authority_followed": return `Authority declaration by ${names.source(e.declared_by)}${e.topic ? ` (“${e.topic}”)` : ""}: also reading ${names.node(e.source, e.node)}`;
    case "ref_unresolved": return `Reference ${e.ref}${where} is unresolved`;
    case "sections_picked": {
      const unread = e.rejected?.length ? `. Not recognised: ${e.rejected.map((r) => [r.source, r.section_id].filter(Boolean).join(" ") || "(empty)").join("; ")}` : "";
      return (e.method === "model"
        ? `The model picked ${e.count} sections`
        : `Keyword ranking (BM25) picked ${e.count} sections${e.reason ? `, because ${e.reason}` : ""}`) + unread;
    }
    case "model_call": {
      const step = { pick: "choose sections", write: "write the answer", repair: "repair the answer" }[e.step] || e.step;
      if (e.status === "retry") return `Model provider busy (HTTP ${e.http}); retrying: ${step}`;
      return e.status === "ok" ? `Model call: ${step}` : `Model call failed (${step}): ${e.reason}`;
    }
    case "conflict_candidates": return e.count
      ? `${e.count} ${e.count === 1 ? "pair" : "pairs"} named together in publishers' authority declarations, sent to the model to check for disagreement`
      : "No pair of the sections read is named in a publisher's authority declaration";
    case "quote_checked": return `Quote check${where}: ${e.status}`;
    case "authority_applied": return `Authority${where} vs ${names.node(e.other_source, e.other_node)}: ${e.outcome.replace(/_/g, " ")}`;
    case "answer_submitted": return `Answer shown: ${e.verified} verified, ${e.unverified} unverified claims, ${e.conflicts} conflicts`;
    default: return e.type;
  }
}

// The controls are built once per container and then only updated, so the slider keeps
// keyboard focus and an in-progress mouse or touch drag while the map re-draws. The event
// list is not a live region: it changes on every event; site.js announces milestones.
const built = new WeakMap();

function build(container, onSeekRef) {
  const slider = el("input", { type: "range", min: "0", max: "0", value: "0", "aria-label": "Replay position",
    oninput: () => onSeekRef.current(Number(slider.value) === Number(slider.max) ? null : Number(slider.value)) });
  const position = el("span", { class: "timeline-pos" });
  const back = el("button", { type: "button", hidden: true, text: "Back to live",
    onclick: () => { onSeekRef.current(null); slider.focus(); } });
  const controls = el("div", { class: "timeline-controls" }, el("label", { class: "timeline-label" }, "Replay ", slider), position, back);
  const list = el("ol", { class: "event-list" });
  const empty = el("p", { class: "timeline-empty", text: "Nothing yet. Each step RuleTrail takes (consent, fetches, hash checks, quote checks) is recorded here and can be replayed on the map." });
  container.replaceChildren(empty, controls, list);
  const parts = { slider, position, back, controls, list, empty, count: -1, onSeekRef };
  built.set(container, parts);
  return parts;
}

export function renderTimeline(container, events, { position, onSeek, names }) {
  const parts = built.get(container) || build(container, { current: onSeek });
  parts.onSeekRef.current = onSeek;
  const total = events.length;
  const at = position === null ? total : Math.min(position, total);
  const live = position === null;

  parts.empty.hidden = total > 0;
  parts.controls.hidden = total === 0;
  parts.list.hidden = total === 0;
  parts.slider.max = String(total);
  if (Number(parts.slider.value) !== at) parts.slider.value = String(at);
  parts.slider.setAttribute("aria-valuetext", `${at} of ${total} events${live ? ", live" : ""}`);
  parts.position.textContent = `${at} / ${total} events${live ? " (live)" : ""}`;
  parts.back.hidden = live;

  const list = parts.list;
  const followLive = live && list.scrollHeight - list.scrollTop - list.clientHeight < 24;
  if (total !== parts.count) {
    list.replaceChildren(...events.map((e) => el("li", { class: `event event-${e.type}` },
      el("span", { class: "event-t", text: `${(e.t / 1000).toFixed(1)}s` }), " ", describeEvent(e, names))));
    parts.count = total;
  }
  [...list.children].forEach((li, i) => li.classList.toggle("future", i >= at));
  // While live, keep the newest event in view unless the visitor has scrolled up to read.
  if (followLive) list.scrollTop = list.scrollHeight;
}

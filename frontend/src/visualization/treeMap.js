// Retrieval map: one block per publisher, each rulebook drawn as an outline tree. Blocks sit
// side by side when there is room and stack when there is not (the side column, phones).
// Compact (the default) draws only the branches that hold a section that was read, cited,
// opened or failed, and counts the rest.
// Colours come from deriveMapState (events only). Unloaded sources show their consent
// state. Followed cross-references are drawn as curves between nodes.
//
// The drawing is for sighted readers and is hidden from assistive technology. The same
// information is rendered as a text list (textContainer) for screen readers, so the map
// adds no tab stops; it is a single tab stop only when it has to scroll sideways.
import { el, svg } from "../ui/dom.js";
import { deriveMapState, nodeStatus } from "./mapState.js";

// The map is drawn at 1:1 (SVG width/height in px equal to its viewBox), so its text keeps
// the size set in app.css. Below MIN_COLUMN per publisher the wrapper scrolls sideways
// instead of shrinking the drawing.
const ROW = 21;
const INDENT = 14;
const HEADER = 64;
const COLUMN_GAP = 24;
const STACK_GAP = 16;
const GUTTER = 16; // stacked blocks leave room on the left for cross-reference curves
const MIN_COLUMN = 200;
const LABEL_CHAR = 7.1; // average px per character at the 13px label size
const TITLE_CHAR = 8.4; // at the 15px semibold title size
// States that keep a branch visible in the compact map.
const ACTIVE = new Set(["cited", "verified", "failed", "selected", "dead-end", "inspected"]);
const CONSENT_WORD = { approved: "allowed", denied: "denied", undecided: "not asked yet" };

export const STATUS_LABELS = {
  cited: "Cited in the answer", verified: "Read, hash verified", failed: "Failed integrity or fetch",
  selected: "Selected for reading", "dead-end": "Opened, no subsections", inspected: "Opened (children listed)",
  listed: "Seen as a summary", unseen: "Not looked at",
};

// Each state has its own shape as well as its colour, so verified, failed and selected
// never differ by hue alone: check in a disc, cross in a square, dot in a ring.
// The same function draws the legend, so the legend and the map cannot drift apart.
export function nodeGlyph(status, cx, cy) {
  const g = svg("g", { class: "glyph" });
  const mark = (d) => svg("path", { d, class: "glyph-mark" });
  switch (status) {
    case "cited":
      g.append(svg("circle", { cx, cy, r: 6.5, class: "glyph-shape" }), mark(`M${cx - 3},${cy + 0.2} l2,2.2 l4,-4.4`));
      break;
    case "verified":
      g.append(svg("circle", { cx, cy, r: 5.5, class: "glyph-shape" }), mark(`M${cx - 2.6},${cy + 0.2} l1.8,1.9 l3.4,-3.8`));
      break;
    case "failed":
      g.append(svg("rect", { x: cx - 5, y: cy - 5, width: 10, height: 10, rx: 1.5, class: "glyph-shape" }),
        mark(`M${cx - 2.4},${cy - 2.4} l4.8,4.8 M${cx + 2.4},${cy - 2.4} l-4.8,4.8`));
      break;
    case "selected":
      g.append(svg("circle", { cx, cy, r: 5, class: "glyph-shape" }), svg("circle", { cx, cy, r: 1.8, class: "glyph-dot" }));
      break;
    default:
      g.append(svg("circle", { cx, cy, r: 4.2, class: "glyph-shape" }));
  }
  return g;
}

export const LEGEND = [
  ["cited", "Cited in the answer"], ["verified", "Read, hash verified"], ["failed", "Failed check"],
  ["selected", "Selected for reading"], ["inspected", "Opened"], ["dead-end", "Opened, no subsections"],
  ["listed", "Seen as a summary"], ["unseen", "Not looked at"],
];

export function renderLegend(list) {
  list.replaceChildren(
    ...LEGEND.map(([status, label]) => el("li", {},
      svg("svg", { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false", class: `legend-glyph map-node status-${status}` },
        nodeGlyph(status, 8, 8)),
      label)),
    el("li", {},
      svg("svg", { width: 22, height: 16, viewBox: "0 0 22 16", "aria-hidden": "true", focusable: "false", class: "legend-glyph" },
        svg("path", { d: "M1,8 H21", class: "map-ref-edge" })),
      "Cross-reference followed"));
}

function flatten(nodes, depth = 0, out = [], parent = null) {
  for (const node of nodes) {
    out.push({ node, depth, parent });
    flatten(node.children, depth + 1, out, node.id);
  }
  return out;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const nodeLabel = (node) => `${node.number ? `${node.number} ` : ""}${node.title}`;

// Text version of the map: per publisher, the sections in each state that matters.
// Unseen sections are counted, not listed, so the list stays short.
const TEXT_ORDER = ["cited", "verified", "failed", "selected", "dead-end", "inspected"];

function describeMap(sources, indexes, state) {
  const labels = new Map(); // "source:id" -> "Publisher §label"
  const items = sources.map((source) => {
    const info = state.sources[source.id] || { consent: "undecided" };
    const index = indexes.get(source.id);
    const head = `${source.label} (${source.level}, ${new URL(source.base_url).host}), consent ${info.consent}.`;
    if (!index || !info.loaded) {
      const note = info.failed ? `Index failed: ${info.failed}.` : info.consent === "denied" ? "Denied, never contacted."
        : info.consent === "approved" ? "Allowed; its index is not loaded yet." : "Not contacted. RuleTrail asks you before reading it.";
      return el("li", {}, `${head} ${note}`);
    }
    const groups = Object.fromEntries(TEXT_ORDER.map((k) => [k, []]));
    let unseen = 0;
    for (const { node } of flatten(index.tree.nodes)) {
      const key = `${source.id}:${node.id}`;
      labels.set(key, `${source.label} ${nodeLabel(node)}`);
      const status = nodeStatus(state.nodes[key]);
      if (groups[status]) groups[status].push(nodeLabel(node));
      else if (status === "unseen") unseen += 1;
    }
    const lines = TEXT_ORDER.filter((k) => groups[k].length).map((k) => el("li", { text: `${STATUS_LABELS[k]}: ${groups[k].join("; ")}.` }));
    lines.push(el("li", { text: `${unseen} ${unseen === 1 ? "section" : "sections"} not looked at.` }));
    return el("li", {}, head, el("ul", {}, lines));
  });
  const edges = state.edges.map((e) => el("li", {
    text: `Cross-reference ${e.ref} followed from ${labels.get(e.from) || e.from} to ${labels.get(e.to) || e.to}.` }));
  return el("ul", {}, items, edges);
}

// Which rows to draw: all of them, or (compact) the active nodes and their ancestors.
function visibleRows(rows, sourceId, state, compact) {
  if (!compact) return rows;
  const parentOf = new Map(rows.map((r) => [r.node.id, r.parent]));
  const keep = new Set();
  for (const { node } of rows) {
    if (!ACTIVE.has(nodeStatus(state.nodes[`${sourceId}:${node.id}`]))) continue;
    for (let id = node.id; id && !keep.has(id); id = parentOf.get(id)) keep.add(id);
  }
  return rows.filter((r) => keep.has(r.node.id));
}

export function renderTreeMap(container, { sources, indexes, events, textContainer, compact = false }) {
  const state = deriveMapState(events);
  const available = Math.floor(container.clientWidth || 900);
  const sideBySide = MIN_COLUMN * sources.length + COLUMN_GAP * (sources.length - 1);
  const stacked = available < sideBySide;
  const width = Math.max(available, stacked ? MIN_COLUMN + GUTTER : sideBySide);
  const columnWidth = stacked ? width - GUTTER : (width - COLUMN_GAP * (sources.length - 1)) / sources.length;
  const positions = new Map(); // "source:id" -> {x, y}
  let height = 0, top = 0;
  const layers = { defs: svg("defs"), edges: svg("g", { class: "map-edges" }), columns: svg("g") };

  sources.forEach((source, column) => {
    const x0 = stacked ? GUTTER : column * (columnWidth + COLUMN_GAP);
    const y0 = stacked ? top : 0;
    const info = state.sources[source.id] || { consent: "undecided" };
    const index = indexes.get(source.id);
    const loaded = index && info.loaded;
    const all = loaded ? flatten(index.tree.nodes) : [];
    const rows = visibleRows(all, source.id, state, compact);
    const read = all.filter(({ node }) => ["cited", "verified"].includes(nodeStatus(state.nodes[`${source.id}:${node.id}`]))).length;
    const hidden = all.length - rows.length;
    const blockHeight = HEADER + 12 + Math.max(rows.length, 1) * ROW + (loaded && hidden ? ROW : 0);

    // Clip each block to its own box: a label wider than the estimate (CJK, long words)
    // can never run into the next publisher's block.
    const clipId = `map-clip-${column}`;
    layers.defs.append(svg("clipPath", { id: clipId }, svg("rect", { x: x0, y: y0, width: columnWidth, height: blockHeight })));
    const group = svg("g", { class: `map-source consent-${info.consent}`, "clip-path": `url(#${clipId})` });
    const meta = [source.level, CONSENT_WORD[info.consent] || info.consent, loaded ? `read ${read} of ${all.length}` : null].filter(Boolean).join(" · ");
    group.append(
      svg("rect", { x: x0, y: y0, width: columnWidth, height: 52, rx: 8, class: "map-source-card" }),
      // The publisher's own colour, as the same identity dot used on the chips.
      svg("circle", { cx: x0 + 15, cy: y0 + 17, r: 5, class: "map-source-swatch", style: `--source:${source.color}` }),
      svg("text", { x: x0 + 27, y: y0 + 22, class: "map-source-title", text: truncate(source.label, Math.floor((columnWidth - 37) / TITLE_CHAR)) }),
      svg("text", { x: x0 + 10, y: y0 + 41, class: "map-source-meta", text: meta }),
    );
    if (loaded) {
      // A thin bar: the share of this rulebook that was read.
      const barWidth = columnWidth - 20;
      group.append(svg("rect", { x: x0 + 10, y: y0 + 46, width: barWidth, height: 3, rx: 1.5, class: "map-read-track" }),
        svg("rect", { x: x0 + 10, y: y0 + 46, width: all.length ? Math.max(read ? 3 : 0, barWidth * read / all.length) : 0, height: 3, rx: 1.5, class: "map-read-bar" }));
    }
    if (!loaded) {
      const note = info.failed ? `Index failed: ${truncate(info.failed, 60)}` : info.consent === "denied" ? "Denied, never contacted"
        : info.consent === "approved" ? "Allowed; index not loaded yet" : "Not contacted. RuleTrail asks first.";
      group.append(svg("text", { x: x0 + 10, y: y0 + HEADER + 16, class: "map-note", text: note }));
    } else {
      if (!rows.length) group.append(svg("text", { x: x0 + 10, y: y0 + HEADER + 16, class: "map-note", text: "No section read yet" }));
      rows.forEach(({ node, depth, parent }, i) => {
        const x = x0 + 12 + depth * INDENT;
        const y = y0 + HEADER + 12 + i * ROW;
        const key = `${source.id}:${node.id}`;
        positions.set(key, { x, y });
        const status = nodeStatus(state.nodes[key]);
        if (parent) {
          const p = positions.get(`${source.id}:${parent}`);
          group.append(svg("path", { d: `M${p.x},${p.y + 5} V${y} H${x - 6}`, class: "map-branch" }));
        }
        const label = nodeLabel(node);
        // A failed section also says so in words, not only by its red square.
        const shown = status === "failed" ? `${label} (failed)` : label;
        group.append(svg("g", { class: `map-node status-${status}`, "data-node": key },
          svg("title", { text: `${label}\n${STATUS_LABELS[status]}${node.pages ? `\npages ${node.pages.join("–")}` : ""}` }),
          nodeGlyph(status, x, y),
          svg("text", { x: x + 11, y: y + 4.5, text: truncate(shown, Math.floor((columnWidth - (x - x0) - 19) / LABEL_CHAR)) })));
      });
      if (hidden && compact) {
        group.append(svg("text", { x: x0 + 10, y: y0 + HEADER + 16 + Math.max(rows.length, 1) * ROW, class: "map-note",
          text: `+${plural(hidden, "section", "sections")} not read` }));
      }
    }
    layers.columns.append(group);
    height = Math.max(height, y0 + blockHeight);
    if (stacked) top += blockHeight + STACK_GAP;
  });

  for (const edge of state.edges) {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (!a || !b) continue;
    // Side by side: an S-curve between columns. Stacked: a bow through the left gutter.
    const d = stacked
      ? `M${a.x},${a.y} C${GUTTER / 4},${a.y} ${GUTTER / 4},${b.y} ${b.x},${b.y}`
      : `M${a.x},${a.y} C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`;
    layers.edges.append(svg("path", { d, class: "map-ref-edge" }, svg("title", { text: `Cross-reference ${edge.ref} followed` })));
  }
  const counts = state.counts;
  const summary = `${plural(counts.read, "section", "sections")} read and verified, ${counts.failed} failed, ${plural(counts.inspected, "branch", "branches")} opened, ${counts.cited} cited, ${plural(state.edges.length, "cross-reference", "cross-references")} followed.`;
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, width, height, "aria-hidden": "true", focusable: "false", class: "tree-map" },
    layers.defs, layers.edges, layers.columns); // edges first, so node labels (with their halo) sit on top
  container.replaceChildren(root);

  // On narrow screens the drawing is wider than its box, which then scrolls sideways:
  // make the box reachable and scrollable from the keyboard only in that case.
  const scrolls = width > container.clientWidth + 1;
  for (const [name, value] of [["tabindex", "0"], ["role", "region"], ["aria-label", "Retrieval map drawing, scrolls sideways"]]) {
    if (scrolls) container.setAttribute(name, value); else container.removeAttribute(name);
  }
  if (textContainer) textContainer.replaceChildren(describeMap(sources, indexes, state));
  return { state, summary };
}

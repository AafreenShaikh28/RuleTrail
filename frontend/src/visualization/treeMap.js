// Retrieval map: one column per publisher, each rulebook drawn as an outline tree.
// Colours come from deriveMapState (events only). Unloaded sources show their consent
// state. Followed cross-references are drawn as curves between nodes.
import { svg } from "../ui/dom.js";
import { deriveMapState, nodeStatus } from "./mapState.js";

const ROW = 17;
const INDENT = 12;
const HEADER = 58;
const COLUMN_GAP = 26;

export const STATUS_LABELS = {
  cited: "Cited in the answer", verified: "Read, hash verified", failed: "Failed integrity or fetch",
  selected: "Selected for reading", "dead-end": "Opened, no subsections", inspected: "Opened (children listed)",
  listed: "Seen as a summary", unseen: "Not looked at",
};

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

export function renderTreeMap(container, { sources, indexes, events }) {
  const state = deriveMapState(events);
  const width = Math.max(container.clientWidth || 900, 640);
  const columnWidth = (width - COLUMN_GAP * (sources.length - 1)) / sources.length;
  const positions = new Map(); // "source:id" -> {x, y}
  let height = HEADER + 40;
  const layers = { edges: svg("g", { class: "map-edges" }), columns: svg("g") };

  sources.forEach((source, column) => {
    const x0 = column * (columnWidth + COLUMN_GAP);
    const info = state.sources[source.id] || { consent: "undecided" };
    const group = svg("g", { class: `map-source consent-${info.consent}` });
    group.append(
      svg("rect", { x: x0, y: 0, width: columnWidth, height: 46, rx: 6, class: "map-source-card", style: `--source:${source.color}` }),
      svg("text", { x: x0 + 10, y: 19, class: "map-source-title", text: truncate(source.label, Math.floor(columnWidth / 7.5)) }),
      svg("text", { x: x0 + 10, y: 36, class: "map-source-meta", text: `${source.level} · ${new URL(source.base_url).host} · ${info.consent}` }),
    );
    const index = indexes.get(source.id);
    if (!index || !info.loaded) {
      const note = info.failed ? `Index failed: ${truncate(info.failed, 60)}` : info.consent === "denied" ? "Denied — never contacted" : "Index not loaded";
      group.append(svg("text", { x: x0 + 10, y: HEADER + 14, class: "map-note", text: note }));
    } else {
      const rows = flatten(index.tree.nodes);
      rows.forEach(({ node, depth, parent }, i) => {
        const x = x0 + 12 + depth * INDENT;
        const y = HEADER + 10 + i * ROW;
        const key = `${source.id}:${node.id}`;
        positions.set(key, { x, y });
        const status = nodeStatus(state.nodes[key]);
        if (parent) {
          const p = positions.get(`${source.id}:${parent}`);
          group.append(svg("path", { d: `M${p.x},${p.y + 5} V${y} H${x - 5}`, class: "map-branch" }));
        }
        const label = `${node.number ? `${node.number} ` : ""}${node.title}`;
        const item = svg("g", { class: `map-node status-${status}`, "data-node": key, tabindex: "0", role: "listitem",
          "aria-label": `${source.label} ${label}: ${STATUS_LABELS[status]}` },
          svg("title", { text: `${label}\n${STATUS_LABELS[status]}${node.pages ? `\npages ${node.pages.join("–")}` : ""}` }),
          svg("circle", { cx: x, cy: y, r: status === "cited" ? 5.5 : 4.2 }),
          svg("text", { x: x + 9, y: y + 4, text: truncate(label, Math.floor((columnWidth - (x - x0) - 14) / 6.4)) }));
        group.append(item);
      });
      height = Math.max(height, HEADER + 20 + rows.length * ROW);
    }
    layers.columns.append(group);
  });

  for (const edge of state.edges) {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (!a || !b) continue;
    const mid = (a.x + b.x) / 2;
    layers.edges.append(svg("path", { d: `M${a.x},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x},${b.y}`, class: "map-ref-edge" },
      svg("title", { text: `Cross-reference ${edge.ref} followed` })));
  }

  const counts = state.counts;
  const summary = `Retrieval map. ${counts.read} sections read and verified, ${counts.failed} failed, ${counts.inspected} branches opened, ${counts.cited} cited, ${state.edges.length} cross-references followed.`;
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, width: "100%", height, role: "img", "aria-label": summary, class: "tree-map" },
    layers.columns, layers.edges);
  container.replaceChildren(root);
  return { state, summary };
}

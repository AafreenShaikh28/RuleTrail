// Derive what the retrieval map shows from recorded events only. Pure function:
// the live view uses all events; replay uses the first k events.
//
// Node states (strongest wins in the drawing): cited > verified > failed > selected
// > inspected (its children were listed) > listed (seen as a child or top level).

export function deriveMapState(events) {
  const sources = {};
  const nodes = {};
  const edges = [];
  const node = (source, id) => (nodes[`${source}:${id}`] ??= { source, id });
  const src = (id) => (sources[id] ??= { id, consent: "undecided", loaded: false, failed: null });
  let question = null;
  let answer = null;

  for (const e of events) {
    switch (e.type) {
      case "question_started": question = e.question; break;
      case "source_approved": src(e.source).consent = "approved"; break;
      case "source_denied": src(e.source).consent = "denied"; break;
      case "index_fetched":
        src(e.source).loaded = true;
        for (const id of e.top_level || []) node(e.source, id).listed = true;
        break;
      case "index_failed": src(e.source).failed = e.reason; break;
      case "node_inspected":
        if (e.node !== "root") node(e.source, e.node).inspected = true;
        for (const id of e.children || []) node(e.source, id).listed = true;
        if (e.node !== "root" && (e.children || []).length === 0) node(e.source, e.node).deadEnd = true;
        break;
      case "section_selected": node(e.source, e.node).selected = true; break;
      case "hash_verified": node(e.source, e.node).verified = true; break;
      case "hash_failed": case "section_failed": node(e.source, e.node).failed = true; break;
      case "ref_followed":
        edges.push({ from: `${e.source}:${e.node}`, to: `${e.target_source}:${e.target_node}`, ref: e.ref });
        break;
      case "answer_submitted":
        answer = { verified: e.verified, unverified: e.unverified, conflicts: e.conflicts };
        for (const key of e.cited || []) {
          const [source, ...rest] = key.split(":");
          node(source, rest.join(":")).cited = true;
        }
        break;
      default: break;
    }
  }
  const all = Object.values(nodes);
  return {
    question, answer, sources, nodes, edges,
    counts: { read: all.filter((n) => n.verified).length, failed: all.filter((n) => n.failed).length,
      inspected: all.filter((n) => n.inspected).length, cited: all.filter((n) => n.cited).length },
  };
}

export function nodeStatus(state) {
  if (!state) return "unseen";
  if (state.cited) return "cited";
  if (state.failed) return "failed";
  if (state.verified) return "verified";
  if (state.selected) return "selected";
  if (state.deadEnd) return "dead-end";
  if (state.inspected) return "inspected";
  if (state.listed) return "listed";
  return "unseen";
}

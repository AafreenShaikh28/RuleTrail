// Conflict candidates: pairs of sections read for this question that a publisher's own
// authority declaration names together ("s1.3 overrides the county's s5.2"). Fast mode
// asks the model to check each pair for disagreement. Code only points at the pairs: a
// conflict is reported only if the model finds one and its quotes pass verification.
//
// Whether a declaration covers two sections is decided by relationApplies, the test
// resolveAuthority uses. Where a declaration names no sections on one side, a section
// counts when its title shares a word with the declaration's topic.

import { relationApplies } from "../verification/authority.js";
import { tokenize } from "../retrieval/bm25.js";

export const MAX_CANDIDATES = 6;

const onTopic = (title, topic) => {
  const words = new Set(tokenize(topic));
  return tokenize(title).some((w) => words.has(w));
};

// read: the sections read for this question, as {source, section_id}.
export function conflictCandidates(read, session, asOf = new Date().toISOString().slice(0, 10)) {
  const byPublisher = new Map();
  for (const { source, section_id } of read) {
    const record = session.evidenceRecord(source, section_id);
    if (!record) continue;
    if (!byPublisher.has(record.publisher_id)) byPublisher.set(record.publisher_id, []);
    byPublisher.get(record.publisher_id).push(record);
  }
  const pairs = new Map();
  for (const [publisherId, authority] of Object.entries(session.authorities())) {
    for (const relation of authority.relations || []) {
      const named = [relation.scope_sections?.length > 0, relation.target_sections?.length > 0];
      const own = (byPublisher.get(publisherId) || []).filter((r) => named[0] || onTopic(r.title, relation.topic || ""));
      const other = (byPublisher.get(relation.target_publisher) || []).filter((r) => named[1] || onTopic(r.title, relation.topic || ""));
      for (const a of own) {
        for (const b of other) {
          if (!relationApplies(relation, a.section_id, relation.target_publisher, b.section_id, asOf)) continue;
          const key = [`${a.source}:${a.section_id}`, `${b.source}:${b.section_id}`].sort().join("|");
          const declaration = `${publisherId} declares that it ${relation.type === "overrides" ? "overrides" : "defers to"} ${relation.target_publisher}${relation.topic ? ` on "${relation.topic}"` : ""}`;
          const found = pairs.get(key);
          if (found) { if (!found.declaration.includes(declaration)) found.declaration += `; ${declaration}`; continue; }
          pairs.set(key, { a: { source: a.source, section_id: a.section_id }, b: { source: b.source, section_id: b.section_id },
            topic: relation.topic || "", declaration, specific: named[0] + named[1] });
        }
      }
    }
  }
  return [...pairs.values()].sort((x, y) => y.specific - x.specific).slice(0, MAX_CANDIDATES)
    .map(({ specific, ...pair }) => pair);
}

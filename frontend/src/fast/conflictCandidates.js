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
const MAX_NOTE = 200;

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
  // One group per relation, ordered without regard to which index happened to load first:
  // "overrides" first, then relations that name sections on more sides, then those that
  // name fewer sections, then publisher id and the order in the publisher's file.
  const relations = Object.entries(session.authorities())
    .flatMap(([publisherId, authority]) => (authority.relations || []).map((relation, index) => {
      const scope = relation.scope_sections?.length || 0, target = relation.target_sections?.length || 0;
      return { publisherId, relation, index, named: [scope > 0, target > 0], sides: (scope > 0) + (target > 0), combinations: (scope || 1) * (target || 1) };
    }))
    .sort((x, y) => (y.relation.type === "overrides") - (x.relation.type === "overrides")
      || y.sides - x.sides || x.combinations - y.combinations
      || (x.publisherId < y.publisherId ? -1 : x.publisherId > y.publisherId ? 1 : x.index - y.index));
  const pairs = new Map(); // every pair once, in the group of the first relation that names it
  const groups = relations.map(({ publisherId, relation, named }) => {
    const group = [];
    const topic = relation.topic || "";
    const own = (byPublisher.get(publisherId) || []).filter((r) => named[0] || onTopic(r.title, topic));
    const other = (byPublisher.get(relation.target_publisher) || []).filter((r) => named[1] || onTopic(r.title, topic));
    const declaration = `${publisherId} declares that it ${relation.type === "overrides" ? "overrides" : "defers to"} ${relation.target_publisher}${topic ? ` on "${topic}"` : ""}`;
    const note = typeof relation.note === "string" ? relation.note.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE) : "";
    for (const a of own) {
      for (const b of other) {
        if (!relationApplies(relation, a.section_id, relation.target_publisher, b.section_id, asOf)) continue;
        const key = [`${a.source}:${a.section_id}`, `${b.source}:${b.section_id}`].sort().join("|");
        const found = pairs.get(key);
        if (found) {
          if (!found.declaration.includes(declaration)) found.declaration += `; ${declaration}`;
          if (note && !found.note) found.note = note;
          continue;
        }
        const pair = { a: { source: a.source, section_id: a.section_id }, b: { source: b.source, section_id: b.section_id },
          topic, declaration, ...(note ? { note } : {}) };
        pairs.set(key, pair);
        group.push(pair);
      }
    }
    return group;
  });
  // Round-robin, so a relation naming many sections cannot crowd out the others.
  const chosen = [];
  for (let round = 0; chosen.length < MAX_CANDIDATES && groups.some((g) => g.length > round); round += 1) {
    for (const group of groups) if (group.length > round && chosen.length < MAX_CANDIDATES) chosen.push(group[round]);
  }
  return chosen;
}

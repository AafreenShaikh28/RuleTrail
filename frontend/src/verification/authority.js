// Apply publisher-DECLARED authority to two provisions that may conflict.
// Nothing is assumed from jurisdiction level ("state beats city" is never inferred).
//
// Input: two provisions {publisher_id, section_id}, each publisher's authority.json,
// and the date to evaluate (relations whose effective_from is later are ignored).
//
// Outcomes:
//   mutual_declaration     one overrides and the other defers to it   → resolved, prevailing set
//   self_deference         one publisher defers to the other          → resolved, prevailing set
//   one_sided_claim        one claims to override; the other is silent → NOT resolved
//   contradicting_claims   both override each other / both defer       → NOT resolved
//   no_declaration         neither declares anything that applies      → NOT resolved

function applies(relation, ownSection, otherPublisher, otherSection, asOf) {
  if (relation.target_publisher !== otherPublisher) return false;
  if (relation.scope_sections?.length && !relation.scope_sections.includes(ownSection)) return false;
  if (relation.target_sections?.length && !relation.target_sections.includes(otherSection)) return false;
  if (relation.effective_from && relation.effective_from > asOf) return false;
  return true;
}

function declared(authority, own, other, asOf) {
  return (authority?.relations || []).filter((r) => applies(r, own.section_id, other.publisher_id, other.section_id, asOf));
}

export function resolveAuthority(a, b, authorities, asOf = new Date().toISOString().slice(0, 10)) {
  const fromA = declared(authorities[a.publisher_id], a, b, asOf);
  const fromB = declared(authorities[b.publisher_id], b, a, asOf);
  const has = (list, type) => list.some((r) => r.type === type);
  const aOverrides = has(fromA, "overrides"), aDefers = has(fromA, "defers_to");
  const bOverrides = has(fromB, "overrides"), bDefers = has(fromB, "defers_to");
  const evidence = [...fromA.map((r) => ({ declared_by: a.publisher_id, ...r })),
                    ...fromB.map((r) => ({ declared_by: b.publisher_id, ...r }))];
  const result = (outcome, resolved, prevailing, explanation) =>
    ({ outcome, resolved, prevailing, explanation, declarations: evidence, as_of: asOf });

  if ((aOverrides && bOverrides) || (aDefers && bDefers) || (aOverrides && aDefers) || (bOverrides && bDefers)) {
    return result("contradicting_claims", false, null, "The publishers' declarations contradict each other, so neither provision can be said to prevail.");
  }
  if ((aOverrides && bDefers) || (bOverrides && aDefers)) {
    const winner = aOverrides ? a : b;
    return result("mutual_declaration", true, winner, `Both publishers declare that ${winner.publisher_id} governs this point.`);
  }
  if (aDefers || bDefers) {
    const winner = aDefers ? b : a;
    const deferring = aDefers ? a : b;
    return result("self_deference", true, winner, `${deferring.publisher_id} declares that it defers to ${winner.publisher_id} on this point.`);
  }
  if (aOverrides || bOverrides) {
    const claimant = aOverrides ? a : b;
    const other = aOverrides ? b : a;
    return result("one_sided_claim", false, null,
      `${claimant.publisher_id} declares that it overrides ${other.publisher_id} here, but ${other.publisher_id} does not declare that it defers. RuleTrail cannot settle this.`);
  }
  return result("no_declaration", false, null, "Neither publisher declares which provision governs. The conflict is unresolved.");
}

// The same test resolveAuthority uses, for code that looks for declared pairs before any
// conflict is reported (Fast mode's conflict candidates).
export { applies as relationApplies };

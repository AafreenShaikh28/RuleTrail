// Which unresolved conflicts a claim touches: it cites a section that is one side of a
// conflict with both quotes verified and no settled authority. Worked out from the answer
// in code, never by the model, and it does not say which side is right. It goes by
// section, so it means "read the conflict too", not "this claim is wrong".

export function disputesOf(claim, conflicts) {
  const cited = new Set(claim.citations.map((c) => `${c.source}:${c.section_id}`));
  return conflicts.filter((c) => !c.authority?.resolved && c.a.verified && c.b.verified
    && [c.a, c.b].some((side) => cited.has(`${side.source}:${side.section_id}`)));
}

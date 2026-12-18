// Re-verify a recorded answer against the live publishers, now.
//
// Nothing here checks anything itself. Consent goes through the dialog it is given;
// sections are loaded by the retrieval session (consent-guarded fetch, SHA-256 against the
// publisher's tree.json); quotes and declared authority are re-checked by
// buildVerifiedAnswer, the same code that checks a live answer.
//
// Each citation of the returned copy gets a display-only `reverify` mark:
//   "now"        its quote was found again in the publisher's current, hash-checked text
//   "changed"    it was verified when recorded, and is not now
//   "still_not"  it was not verified when recorded, and still is not
//   "not"        it could not be re-checked (publisher not allowed, or not reachable)

import { buildVerifiedAnswer } from "../actions/ruletrailActions.js";
import { MAX_SECTION_BUDGET, MAX_SECTIONS_PER_CALL } from "../retrieval/session.js";

export const REVERIFY_REASON = "This is a recorded run. RuleTrail reads the cited sections again from each publisher to check that every quote is still in their text.";

const citationsOf = (answer) => [...answer.claims.flatMap((c) => c.citations), ...answer.conflicts.flatMap((c) => [c.a, c.b])];
const ref = ({ source, section_id, quote }) => ({ source, section_id, quote });

function marked(answer, markOf, status, reason = "") {
  let i = 0;
  const mark = (c) => ({ ...c, reverify: markOf(c, i++) });
  return {
    ...answer,
    claims: answer.claims.map((claim) => ({ ...claim, citations: claim.citations.map(mark) })),
    conflicts: answer.conflicts.map((conflict) => ({ ...conflict, a: mark(conflict.a), b: mark(conflict.b) })),
    reverification: { status, reason, at: new Date().toISOString() },
  };
}

const notRechecked = (answer, reason) => marked(answer, () => "not", "not_reverified", reason);

export async function reverifyRecording({ answer, session, events, sources, askConsent }) {
  const cited = citationsOf(answer);
  const known = new Set(sources.map((s) => s.id));
  const ids = [...new Set(cited.map((c) => c.source))].filter((id) => known.has(id));
  if (!ids.length) return notRechecked(answer, "The recording cites no publisher in RuleTrail's directory.");
  const wanted = [...new Map(cited.filter((c) => known.has(c.source)).map((c) => [`${c.source}:${c.section_id}`, { source: c.source, section_id: c.section_id }])).values()];
  const budget = Math.min(MAX_SECTION_BUDGET, Math.max(1, wanted.length));

  const decision = await askConsent({ sources: ids, reason: REVERIFY_REASON, section_budget: budget });
  if (!decision) return notRechecked(answer, "The consent request was closed, so nothing was re-checked.");
  for (const [verdict, chosen] of [["approved", decision.approved], ["denied", decision.denied]]) {
    for (const id of chosen) {
      const origin = session.originOf(id);
      session.consent.record(origin, verdict, REVERIFY_REASON);
      events.add(`source_${verdict}`, { source: id, origin });
    }
  }
  if (!decision.approved.length) return notRechecked(answer, "No publisher was allowed, so nothing was re-checked.");
  session.setBudget(budget);

  const loads = await Promise.allSettled(decision.approved.map((id) => session.fetchIndex(id)));
  const loaded = new Set(decision.approved.filter((id, i) => loads[i].status === "fulfilled"));
  const toRead = wanted.filter((w) => loaded.has(w.source));
  for (let i = 0; i < toRead.length; i += MAX_SECTIONS_PER_CALL) {
    await session.readSections(toRead.slice(i, i + MAX_SECTIONS_PER_CALL), { reason: "re-verify a recorded run" });
  }

  // The live checker, on the recorded claims, conflicts and quotes.
  const checked = buildVerifiedAnswer({
    status: answer.status, summary: answer.summary, gaps: answer.gaps,
    claims: answer.claims.map((c) => ({ text: c.text, citations: c.citations.map(ref) })),
    conflicts: answer.conflicts.map((c) => ({ topic: c.topic, a: ref(c.a), b: ref(c.b) })),
  }, session, events);
  const now = citationsOf(checked);
  const result = marked(answer, (recorded, i) => {
    if (!loaded.has(recorded.source)) return "not";
    if (now[i]?.verified) return "now";
    return recorded.verified ? "changed" : "still_not";
  }, "reverified");
  const skipped = ids.filter((id) => !loaded.has(id));
  if (skipped.length) result.reverification.reason = `Not re-checked: ${skipped.join(", ")} (not allowed or not reachable).`;
  return result;
}

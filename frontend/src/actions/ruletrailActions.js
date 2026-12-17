// The website_* tools of the RuleTrail network. Each one is a thin wrapper around the
// RetrievalSession or a verifier; none of them trusts the model's own claims.

import { resolveAuthority } from "../verification/authority.js";
import { isVerified } from "../verification/quoteVerifier.js";
import { ConsentRequiredError } from "../networking/guardedFetch.js";

const SOURCE = { type: "string", minLength: 3, maxLength: 64, description: "A source id from RuleTrail's directory." };
const SECTION = { type: "string", minLength: 1, maxLength: 64, description: "A section id from the source's tree. Never guess one." };
const QUOTE = { type: "string", minLength: 12, maxLength: 600, description: "Words copied exactly from the section text." };
const CITATION = { type: "object", additionalProperties: false, required: ["source", "section_id", "quote"],
  properties: { source: SOURCE, section_id: SECTION, quote: QUOTE } };
const PROVISION = { type: "object", additionalProperties: false, required: ["source", "section_id"],
  properties: { source: SOURCE, section_id: SECTION } };
const object = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });

// Turn thrown errors into results the model can act on, keeping the reason.
async function safely(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConsentRequiredError) {
      return { ok: false, needs_consent: error.origin, reason: `${error.message} The navigator must ask with website_request_source_access.` };
    }
    return { ok: false, reason: error.message };
  }
}

// The writer may revise a shown answer once, to fix failed quotes.
const MAX_SUBMISSIONS = 2;

export function createRuletrailActions({ session, broker, answers, events }) {
  return [
    {
      name: "request_source_access", effect: "irreversible",
      description: "Start a question and ask the visitor's permission to contact publisher sites; sets the read budget. Give question on the first request of a new question only. The browser shows the visitor each origin and your reason; they allow or deny each one. Allowed sources' indexes are loaded at once. Returns which sources were allowed. Never use a denied source.",
      inputSchema: object({
        question: { type: "string", minLength: 3, maxLength: 2000, description: "The visitor's question, on the first request for it only." },
        sources: { type: "array", minItems: 1, maxItems: 6, items: SOURCE },
        reason: { type: "string", minLength: 10, maxLength: 300, description: "One sentence the visitor reads: why these sources are needed." },
        section_budget: { type: "integer", minimum: 1, maximum: 20, description: "Most sections to read for this question (default 12)." },
      }, ["sources", "reason"]),
      execute: async (args) => {
        // site.js starts the question when the dialog opens; this covers runs without it.
        if (args.question) session.ensureQuestion(args.question);
        const decision = broker.take(args);
        if (!decision) {
          // No decision was made in RuleTrail's dialog for these arguments: fail closed.
          return { ok: false, reason: "No consent decision was recorded for this request, so nothing was allowed." };
        }
        for (const id of decision.approved) {
          session.consent.record(session.originOf(id), "approved", args.reason);
          events.add("source_approved", { source: id, origin: session.originOf(id) });
        }
        for (const id of decision.denied) {
          session.consent.record(session.originOf(id), "denied", args.reason);
          events.add("source_denied", { source: id, origin: session.originOf(id) });
        }
        if (args.section_budget) session.setBudget(args.section_budget);
        // Load the allowed indexes now, in parallel, so the scout's first call is a cache hit.
        await Promise.allSettled(decision.approved.map((id) => session.fetchIndex(id)));
        return { ok: true, allowed: decision.approved, denied: decision.denied, section_budget: session.budget.limit,
          next: decision.approved.length ? "Ask source_scout with the question and the allowed source ids." : "Nothing was allowed: say so; do not answer from general knowledge." };
      },
    },
    {
      name: "fetch_index", effect: "read",
      description: "Get the outline of allowed sources, all in one call: document, declared authority, top-level sections (id, title, summary) and their subsections (id, title; more = how many deeper subsections). Works only for sources the visitor allowed.",
      inputSchema: object({ sources: { type: "array", minItems: 1, maxItems: 6, items: SOURCE } }),
      execute: async (args) => ({ indexes: await Promise.all([...new Set(args.sources)].map((id) => safely(() => session.fetchIndex(id)))) }),
    },
    {
      name: "list_children", effect: "read",
      description: "List the subsections (id, title, summary) of one section deeper than the outline shows. dead_end true means it has no subsections.",
      inputSchema: object({ source: SOURCE, node_id: { type: "string", minLength: 1, maxLength: 64 } }),
      execute: (args) => safely(async () => session.listChildren(args.source, args.node_id)),
    },
    {
      name: "read_sections", effect: "read",
      description: "Read the exact text of up to 6 sections. Each is checked against the publisher's SHA-256 hash; a failed check returns no text. Each read counts against the budget. Results list the section's references (ref_id).",
      inputSchema: object({
        sections: { type: "array", minItems: 1, maxItems: 6, items: PROVISION },
        reason: { type: "string", minLength: 3, maxLength: 200, description: "Why these sections." },
      }, ["sections"]),
      execute: (args) => safely(() => session.readSections(args.sections, { reason: args.reason || "selected" })),
    },
    {
      name: "follow_ref", effect: "read",
      description: "Follow one cross-reference (ref_id from a read section) and read its target, which may be in another publisher's rulebook. If that publisher is not allowed yet, the result says so: report it, never guess its text.",
      inputSchema: object({ source: SOURCE, ref_id: { type: "string", minLength: 2, maxLength: 12 } }),
      execute: (args) => safely(() => session.followRef(args.source, args.ref_id)),
    },
    {
      name: "submit_answer", effect: "write",
      description: "Show the answer to the visitor. Give claims with citations (quotes copied exactly), conflicts between provisions (both quotes), and gaps the sources do not answer. The browser checks every quote and what each publisher declares about authority itself; never decide which rule wins. A failed quote is shown as not verified, and the result lists it: you may then submit once more with it corrected or dropped.",
      inputSchema: object({
        status: { type: "string", enum: ["answered", "partial", "not_found", "needs_clarification"] },
        summary: { type: "string", minLength: 10, maxLength: 800 },
        claims: { type: "array", maxItems: 12, items: object({
          text: { type: "string", minLength: 5, maxLength: 500 },
          citations: { type: "array", minItems: 1, maxItems: 4, items: CITATION } }) },
        conflicts: { type: "array", maxItems: 5, items: object({
          topic: { type: "string", minLength: 3, maxLength: 200 }, a: CITATION, b: CITATION }) },
        gaps: { type: "array", maxItems: 6, items: { type: "string", minLength: 3, maxLength: 300 } },
      }, ["status", "summary", "claims", "conflicts", "gaps"]),
      execute: (args) => {
        const question = session.question;
        if (question && question.submissions >= MAX_SUBMISSIONS) {
          return { ok: false, reason: "The answer was already shown and revised once. Reply to the navigator in one sentence." };
        }
        const answer = buildVerifiedAnswer(args, session, events);
        if (question) question.submissions = (question.submissions || 0) + 1;
        answers.add(answer);
        const failed = [...answer.claims.flatMap((c) => c.citations.filter((x) => !x.verified).map((x) => ({ claim: c.text, ...x }))),
          ...answer.conflicts.flatMap((c) => [c.a, c.b].filter((x) => !x.verified).map((x) => ({ claim: c.topic, ...x })))]
          .map((x) => ({ claim: x.claim, source: x.source, section_id: x.section_id, status: x.verification }));
        const canRevise = failed.length > 0 && (!question || question.submissions < MAX_SUBMISSIONS);
        return {
          ok: true, shown_to_visitor: true,
          verified_claims: answer.claims.filter((c) => c.verified).length,
          failed_quotes: failed,
          conflicts: answer.conflicts.map((c) => ({ topic: c.topic, outcome: c.authority.outcome })),
          next: canRevise ? "Some quotes failed (not_found: not in that section's text; section_not_read: never read). Submit once more with each copied exactly from the evidence, or drop it; otherwise reply in one sentence."
            : "Reply to the navigator in one sentence.",
        };
      },
    },
  ];
}

// Re-verify a submitted answer in code. Exported for tests.
export function buildVerifiedAnswer(args, session, events) {
  const check = (citation) => {
    const [result] = session.verifyQuotes([citation]);
    const record = session.evidenceRecord(citation.source, citation.section_id);
    return { ...citation, verification: result.status, verified: isVerified(result), start: result.start, end: result.end,
      pages: record?.pages ?? null, title: record?.title ?? null, document: record?.document?.title ?? null,
      source_file: record?.source_file ?? null, hash: record?.hash ?? null };
  };
  const claims = args.claims.map((claim) => {
    const citations = claim.citations.map(check);
    return { text: claim.text, citations, verified: citations.length > 0 && citations.every((c) => c.verified) };
  });
  const conflicts = args.conflicts.map((conflict) => {
    const a = check(conflict.a), b = check(conflict.b);
    let authority;
    try {
      const idOf = (s) => session.requireIndex(s).publisher.publisher.id;
      authority = resolveAuthority({ publisher_id: idOf(a.source), section_id: a.section_id },
        { publisher_id: idOf(b.source), section_id: b.section_id }, session.authorities());
      events.add("authority_applied", { source: a.source, node: a.section_id, other_source: b.source, other_node: b.section_id, outcome: authority.outcome });
    } catch (error) {
      authority = { outcome: "error", resolved: false, prevailing: null, explanation: error.message, declarations: [] };
    }
    return { topic: conflict.topic, a, b, authority };
  });
  const answer = {
    question: session.question?.text ?? null, question_id: session.question?.id ?? null, created_at: new Date().toISOString(),
    status: args.status, summary: args.summary, claims, conflicts, gaps: args.gaps,
    sections_read: [...session.evidence.values()].map((r) => ({ source: r.source, section_id: r.section_id, title: r.title })),
    budget: { ...session.budget },
  };
  events.add("answer_submitted", { verified: claims.filter((c) => c.verified).length, unverified: claims.filter((c) => !c.verified).length,
    conflicts: conflicts.length, status: args.status,
    cited: [...new Set(claims.flatMap((c) => c.citations.filter((x) => x.verified).map((x) => `${x.source}:${x.section_id}`)))] });
  return answer;
}

// The website_* tools of the RuleTrail network. Each one is a thin wrapper around the
// RetrievalSession or a verifier; none of them trusts the model's own claims.

import { resolveAuthority } from "../verification/authority.js";
import { isVerified } from "../verification/quoteVerifier.js";
import { ConsentRequiredError } from "../networking/guardedFetch.js";

const SOURCE = { type: "string", minLength: 3, maxLength: 64, description: "A source id from website_list_sources." };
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
      return { ok: false, needs_consent: error.origin, reason: `${error.message} Ask with website_request_source_access.` };
    }
    return { ok: false, reason: error.message };
  }
}

export function createRuletrailActions({ session, broker, answers, events }) {
  return [
    {
      name: "list_sources", effect: "read",
      description: "Start a new question: give the visitor's question. Returns RuleTrail's directory of rulebook publishers (id, label, level, origin) and whether the visitor already allowed each origin. Call it once per question, first.",
      inputSchema: object({ question: { type: "string", minLength: 3, maxLength: 2000 } }),
      execute: (args) => ({ sources: session.startQuestion(args.question) }),
    },
    {
      name: "request_source_access", effect: "irreversible",
      description: "Ask the visitor's permission to contact publisher sites, and set the read budget. The browser shows the visitor each origin and your reason; they allow or deny each one. Returns which sources were allowed. Never fetch from a denied source.",
      inputSchema: object({
        sources: { type: "array", minItems: 1, maxItems: 6, items: SOURCE },
        reason: { type: "string", minLength: 10, maxLength: 300, description: "One sentence the visitor reads: why these sources are needed." },
        section_budget: { type: "integer", minimum: 1, maximum: 20, description: "Most sections to read for this question (default 12)." },
      }, ["sources", "reason"]),
      execute: (args) => {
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
        return { ok: true, allowed: decision.approved, denied: decision.denied, section_budget: session.budget.limit };
      },
    },
    {
      name: "fetch_index", effect: "read",
      description: "Load one allowed source's tree index: publisher, version, effective date, declared authority and top-level sections (id, title, summary). Works only for sources the visitor allowed.",
      inputSchema: object({ source: SOURCE }),
      execute: (args) => safely(() => session.fetchIndex(args.source)),
    },
    {
      name: "list_children", effect: "read",
      description: "List the subsections (id, title, summary, pages) of one section of a loaded source, to explore a branch. node_id \"root\" lists the top level. dead_end true means it has no subsections.",
      inputSchema: object({ source: SOURCE, node_id: { type: "string", minLength: 1, maxLength: 64 } }),
      execute: (args) => safely(async () => session.listChildren(args.source, args.node_id)),
    },
    {
      name: "read_sections", effect: "read",
      description: "Read the exact text of up to 6 selected sections. Each is checked against the publisher's SHA-256 hash; a failed check returns no text. Each read counts against the budget. Results list the section's references (ref_id) to other sections.",
      inputSchema: object({
        sections: { type: "array", minItems: 1, maxItems: 6, items: PROVISION },
        reason: { type: "string", minLength: 3, maxLength: 200, description: "Why these sections." },
      }, ["sections"]),
      execute: (args) => safely(() => session.readSections(args.sections, { reason: args.reason || "selected" })),
    },
    {
      name: "follow_ref", effect: "read",
      description: "Follow one cross-reference (ref_id from a read section) and read its target, which may be in another publisher's rulebook. If that publisher is not allowed yet, the result says so: ask with website_request_source_access, never guess its text.",
      inputSchema: object({ source: SOURCE, ref_id: { type: "string", minLength: 2, maxLength: 12 } }),
      execute: (args) => safely(() => session.followRef(args.source, args.ref_id)),
    },
    {
      name: "verify_quotes", effect: "read",
      description: "Check quotes against the hash-verified text of sections read in this session. Status exact or normalized means verified; not_found, invalid or section_not_read means it must not be presented as a quote.",
      inputSchema: object({ quotes: { type: "array", minItems: 1, maxItems: 20, items: CITATION } }),
      execute: (args) => ({ results: session.verifyQuotes(args.quotes) }),
    },
    {
      name: "apply_authority", effect: "read",
      description: "For two provisions that seem to conflict, report what the two publishers DECLARE about which governs. Outcomes: mutual_declaration or self_deference (resolved), one_sided_claim, contradicting_claims or no_declaration (unresolved). Never treat a declaration as established law.",
      inputSchema: object({ a: PROVISION, b: PROVISION }),
      execute: (args) => safely(async () => {
        const ids = [args.a, args.b].map((p) => session.requireIndex(p.source).publisher.publisher.id);
        const result = resolveAuthority({ publisher_id: ids[0], section_id: args.a.section_id },
          { publisher_id: ids[1], section_id: args.b.section_id }, session.authorities());
        events.add("authority_applied", { source: args.a.source, node: args.a.section_id, other_source: args.b.source, other_node: args.b.section_id, outcome: result.outcome });
        return result;
      }),
    },
    {
      name: "submit_answer", effect: "write",
      description: "Show the final answer to the visitor. Give claims with citations (quotes copied exactly), conflicts between provisions, and gaps the sources do not answer. The browser re-checks every quote and the declared authority itself; unverified claims are shown as unverified. Call it once per question, then reply in one or two sentences.",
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
        const answer = buildVerifiedAnswer(args, session, events);
        answers.add(answer);
        return {
          ok: true, shown_to_visitor: true,
          verified_claims: answer.claims.filter((c) => c.verified).length,
          unverified_claims: answer.claims.filter((c) => !c.verified).map((c) => c.text),
          conflicts: answer.conflicts.map((c) => ({ topic: c.topic, outcome: c.authority.outcome, resolved: c.authority.resolved })),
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

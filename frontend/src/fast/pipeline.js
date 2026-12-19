// Fast mode: one question in five fixed steps, with two model calls (pick sections, write
// the answer) and at most one repair. It uses the same session, consent, hash checks and
// quote verification as Agent mode, and records the same events, so the map and the trail
// work unchanged. It runs outside the agent runtime, so no per-message time limit applies.

import { Bm25Index } from "../retrieval/bm25.js";
import { MAX_SECTIONS_PER_CALL } from "../retrieval/session.js";
import { ANSWER_SCHEMA } from "../actions/answerSchema.js";
import { buildVerifiedAnswer } from "../actions/ruletrailActions.js";
import { pickMessages, repairMessages, writeMessages } from "./prompts.js";
import { conflictCandidates } from "./conflictCandidates.js";
import { MAX_PICKS, validPicks } from "./picks.js";
import { relationApplies } from "../verification/authority.js";

export const FAST_BUDGET = 16; // up to 12 picked sections, the rest for references
const FALLBACK_PICKS = 8;
export const CONSENT_REASON = "These rulebooks may each regulate your question. Fast mode reads only the sections it picks from them.";

const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// At most max characters, ending at a sentence if one ends in time, else after a whole word.
const MIN_SUMMARY = ANSWER_SCHEMA.properties.summary.minLength;
export function clipSummary(value, max = ANSWER_SCHEMA.properties.summary.maxLength) {
  const full = typeof value === "string" ? value.trim() : "";
  if (full.length <= max) return full;
  let end = 0;
  // A sentence end is followed by a space, so "Section 5.2" is not one.
  for (const match of full.matchAll(/[.?!]["'”’)]*(?=\s|$)/g)) {
    const at = match.index + match[0].length;
    if (at > max) break;
    if (at >= MIN_SUMMARY) end = at;
  }
  if (end) return full.slice(0, end);
  const head = full.slice(0, max); // one character is needed for the "…"
  const space = head.search(/\s\S*$/);
  return `${(space > 0 ? head.slice(0, space) : head.slice(0, max - 1)).trimEnd()}…`;
}

const list = (value) => (Array.isArray(value) ? value : []);

// Drop whatever does not fit the answer schema. Quotes are never shortened or edited.
export function cleanDraft(draft) {
  const citation = (c) => (typeof c?.source === "string" && c.source.length >= 3 && c.source.length <= 64
    && typeof c.section_id === "string" && c.section_id.length >= 1 && c.section_id.length <= 64
    && typeof c.quote === "string" && c.quote.length >= 12 && c.quote.length <= 600
    ? { source: c.source, section_id: c.section_id, quote: c.quote } : null);
  const claims = list(draft?.claims).map((claim) => ({ text: text(claim?.text, 500), citations: list(claim?.citations).map(citation).filter(Boolean).slice(0, 4) }))
    .filter((claim) => claim.text.length >= 5 && claim.citations.length).slice(0, 12);
  const conflicts = list(draft?.conflicts).map((c) => ({ topic: text(c?.topic, 200), a: citation(c?.a), b: citation(c?.b) }))
    .filter((c) => c.topic.length >= 3 && c.a && c.b).slice(0, 5);
  const gaps = list(draft?.gaps).map((g) => text(g, 300)).filter((g) => g.length >= 3).slice(0, 6);
  return {
    status: ANSWER_SCHEMA.properties.status.enum.includes(draft?.status) ? draft.status : "partial",
    summary: clipSummary(draft?.summary), claims, conflicts, gaps,
  };
}

// Returns {ok, draft} or {ok: false, problem}.
function checkDraft(raw, validate) {
  const draft = cleanDraft(raw);
  if (list(raw?.claims).length && !draft.claims.length) return { ok: false, problem: "No claim had a usable citation (source, section_id and a quote of 12 to 600 characters)." };
  try {
    validate(ANSWER_SCHEMA, draft);
  } catch (error) {
    return { ok: false, problem: `The JSON did not match the shape: ${error.message}` };
  }
  return { ok: true, draft };
}

export function keywordPicks(question, session, allowed, limit = FALLBACK_PICKS) {
  // Titles and summaries only, so nothing is downloaded to choose what to download.
  const documents = allowed.flatMap((source) => [...session.indexes.get(source).nodes.values()]
    .map(({ node }) => ({ source, section_id: node.id, title: node.title, text: node.summary })));
  return new Bm25Index(documents).search(question, { limit })
    .map(({ source, section_id }) => ({ source, section_id, reason: "keyword match" }));
}

// Sections an authority declaration names across from a section already read, so that both
// sides of a declared pair can be compared. Only relations in force that name sections on
// both sides. "overrides" relations come first, in case the budget does not cover them all.
export function declaredCounterparts(read, authorities, asOf = new Date().toISOString().slice(0, 10)) {
  const have = new Set(read.map((s) => `${s.source}:${s.section_id}`));
  const relations = Object.entries(authorities)
    .flatMap(([declaredBy, authority]) => (authority.relations || []).map((relation) => ({ declaredBy, relation })))
    .filter(({ relation: r }) => r.scope_sections?.length && r.target_sections?.length
      && relationApplies(r, r.scope_sections[0], r.target_publisher, r.target_sections[0], asOf))
    .sort((x, y) => (y.relation.type === "overrides") - (x.relation.type === "overrides"));
  const missing = new Map();
  for (const { declaredBy, relation } of relations) {
    const own = { source: declaredBy, ids: relation.scope_sections };
    const target = { source: relation.target_publisher, ids: relation.target_sections };
    for (const [from, to] of [[own, target], [target, own]]) {
      if (!from.ids.some((id) => have.has(`${from.source}:${id}`))) continue;
      for (const id of to.ids) {
        const key = `${to.source}:${id}`;
        if (!have.has(key) && !missing.has(key)) {
          missing.set(key, { source: to.source, section_id: id, declaredBy, other: relation.target_publisher, topic: relation.topic || "" });
        }
      }
    }
  }
  return [...missing.values()];
}

// The opening of a section's text, as an exact quote (12 to 600 characters), or null.
export function openingQuote(text) {
  const raw = String(text ?? "").trim();
  // Whole sentences until the quote is long enough, else the text itself.
  let end = raw.length;
  for (const match of raw.matchAll(/[.;:](?=\s|$)/g)) {
    if (match.index + 1 >= 12) { end = match.index + 1; break; }
  }
  const quote = raw.slice(0, Math.min(end, 600)).trim();
  return quote.length >= 12 ? quote : null;
}

// When the model cannot write the answer, show what was read: each section with its
// opening words as a quote, checked in code like any other. No model-written text.
export function evidenceDraft(sections, why, label) {
  const claims = sections.slice(0, 12).map((s) => {
    const quote = openingQuote(s.text);
    return quote && { text: `${label(s.source)}, §${s.section_id.replace(/^s/, "")} ${s.title}`.slice(0, 500),
      citations: [{ source: s.source, section_id: s.section_id, quote }] };
  }).filter(Boolean);
  return {
    status: "partial",
    summary: "No model summary: the AI model did not finish writing. These are the sections RuleTrail read for this question, each with its opening words checked against the publisher's text. Synthetic rulebooks for a fictional jurisdiction; not legal advice.",
    claims, conflicts: [], gaps: [`The AI model did not write an answer: ${why}`.slice(0, 300)],
  };
}

// askConsent(args) -> {approved, denied} or null. validate(schema, value) throws if invalid.
// onStage(message, {quiet}) reports progress; quiet marks streaming counts.
export async function runFast({ question, sources, session, events, answers, client, askConsent, validate,
  budget = FAST_BUDGET, onStage = () => {} }) {
  const stats = { calls: 0, fallback: false, repaired: false, evidenceOnly: false };
  const noAnswer = (reason) => ({ answered: false, reason, stats });
  const label = (id) => sources.find((s) => s.id === id)?.label || id;

  // One model step: counted once, however many rate-limit retries it needs.
  async function call(step, messages, doing) {
    stats.calls += 1;
    let shown = 0;
    try {
      const reply = await client.chatJson(messages, {
        onRetry: ({ status, attempt, waitMs }) => {
          events.add("model_call", { step, status: "retry", http: status, attempt });
          onStage(`The model provider is busy (HTTP ${status}). Trying again in ${Math.ceil(waitMs / 1000)} seconds.`);
        },
        onProgress: (chars) => {
          if (chars - shown < 400) return;
          shown = chars;
          onStage(`${doing}: ${chars} characters received so far.`, { quiet: true });
        },
      });
      events.add("model_call", { step, status: "ok" });
      return reply;
    } catch (error) {
      events.add("model_call", { step, status: "failed", reason: error.message });
      throw error;
    }
  }

  // 1. Start and consent.
  session.startQuestion(question);
  const asked = session.question.text;
  const ids = sources.map((s) => s.id);
  const decision = await askConsent({ sources: ids, reason: CONSENT_REASON, section_budget: budget });
  if (!decision) return noAnswer("No publisher was contacted: the consent request was closed without a decision. Ask again when you are ready to choose.");
  for (const [verdict, chosen] of [["approved", decision.approved], ["denied", decision.denied]]) {
    for (const id of chosen) {
      const origin = session.originOf(id);
      session.consent.record(origin, verdict, CONSENT_REASON);
      events.add(`source_${verdict}`, { source: id, origin });
    }
  }
  if (!decision.approved.length) return noAnswer("No publisher was allowed, so nothing was read and there is nothing to answer from. Ask again to choose publishers.");
  session.setBudget(budget);

  // 2. Indexes of the allowed sources.
  onStage("Loading the outlines of the allowed rulebooks.");
  const codeGaps = [];
  const loads = await Promise.allSettled(decision.approved.map((id) => session.fetchIndex(id)));
  const allowed = decision.approved.filter((id, i) => {
    if (loads[i].status === "fulfilled") return true;
    codeGaps.push(`${label(id)} could not be loaded.`);
    return false;
  });
  if (!allowed.length) return noAnswer("None of the allowed rulebooks could be loaded. Check that the publisher sites are running, then ask again.");

  // 3. Pick sections (model call 1), or rank the outlines by keywords.
  onStage("Choosing which sections to read (model call 1 of 2).");
  let picks = [], rejected = [], why = "";
  try {
    ({ picks, rejected } = validPicks(await call("pick", pickMessages(asked, allowed.map((id) => session.indexSummary(id)), MAX_PICKS), "Choosing sections"), session, allowed));
    if (!picks.length) why = "the model named no section that exists";
  } catch (error) {
    why = error.message;
  }
  const method = picks.length ? "model" : "bm25";
  if (!picks.length) {
    stats.fallback = true;
    picks = keywordPicks(asked, session, allowed);
  }
  events.add("sections_picked", { method, count: picks.length, ...(why ? { reason: why } : {}), ...(rejected.length ? { rejected } : {}) });
  if (!picks.length) return noAnswer("No section of the allowed rulebooks matched the question. Try different words.");

  // 4. Read, then follow references one level deep, all inside the budget.
  onStage("Reading and checking the chosen sections.");
  const read = new Map();
  const tried = new Set();
  const keep = (section) => {
    tried.add(`${section.source}:${section.section_id}`);
    if (section.ok) read.set(`${section.source}:${section.section_id}`, section);
    else if (section.integrity === "failed") codeGaps.push(`${label(section.source)} ${section.section_id} failed its integrity check and was withheld.`);
  };
  for (let i = 0; i < picks.length; i += MAX_SECTIONS_PER_CALL) {
    const chunk = picks.slice(i, i + MAX_SECTIONS_PER_CALL);
    const result = await session.readSections(chunk, { reason: method === "model" ? "picked by the model" : "keyword match" });
    result.sections.forEach(keep);
  }
  for (const section of [...read.values()]) {
    for (const ref of section.references || []) {
      const full = session.indexes.get(section.source).refs.refs.find((r) => r.id === ref.ref_id);
      const target = full.kind === "internal" ? section.source : full.target_publisher;
      // Do not record a reference as followed when its target cannot be read any more.
      const unread = !session.evidenceRecord(target, full.target_section);
      if (full.status === "resolved" && unread && session.budget.used >= session.budget.limit) continue;
      const result = await session.followRef(section.source, ref.ref_id);
      if (result.needs_consent) codeGaps.push(`A rule refers to ${label(target)} ${full.target_section}, which you did not allow RuleTrail to read.`);
      for (const found of result.sections || []) keep(found);
    }
  }
  // Read the other side of declared relations, one level: what is read here is not followed.
  const unreadable = new Map(); // one gap per declaring publisher, other publisher and cause
  const skip = (item, cause) => {
    const id = `${item.declaredBy}|${item.other}|${cause}`;
    if (!unreadable.has(id)) unreadable.set(id, { ...item, cause, numbers: [] });
    unreadable.get(id).numbers.push(`§${item.section_id.replace(/^s/, "")}`);
  };
  const authorities = Object.fromEntries(Object.entries(session.authorities()).filter(([id]) => allowed.includes(id)));
  for (const item of declaredCounterparts([...read.values()], authorities)) {
    const { source, section_id } = item;
    if (!sources.some((s) => s.id === source)) continue;
    if (!decision.approved.includes(source)) { skip(item, "which you did not allow RuleTrail to read"); continue; }
    if (!session.indexes.get(source)?.nodes.has(section_id)) continue; // not loaded (already a gap), or no such section
    if (!session.evidenceRecord(source, section_id)) {
      if (session.budget.used >= session.budget.limit) { skip(item, "which was not read because the section budget was used up"); continue; }
      if (tried.has(`${source}:${section_id}`)) continue; // it already failed once
    }
    events.add("authority_followed", { source, node: section_id, declared_by: item.declaredBy, topic: item.topic });
    const result = await session.readSections([{ source, section_id }], { reason: "authority declaration" });
    result.sections.forEach(keep);
  }
  for (const { declaredBy, other, cause, numbers, source } of unreadable.values()) {
    // The unread sections can be on either side of the relation.
    const unread = source === other ? `${label(declaredBy)} declares a relation with ${label(other)} ${numbers.join(", ")}`
      : `${label(other)} has a declared relation with ${label(declaredBy)} ${numbers.join(", ")}`;
    codeGaps.push(`${unread}, ${numbers.length > 1 ? cause.replace("which was", "which were") : cause}.`);
  }
  if (!read.size) return noAnswer("None of the chosen sections could be read and verified, so there is nothing to answer from.");

  // Pairs the publishers' own declarations name together, for the model to check.
  const pairs = conflictCandidates([...read.values()], session);
  events.add("conflict_candidates", { count: pairs.length, pairs: pairs.map((p) => [`${p.a.source}:${p.a.section_id}`, `${p.b.source}:${p.b.section_id}`]) });

  // 5. Write the answer (model call 2), then verify it in code.
  onStage("Writing the answer (model call 2 of 2).");
  const sections = [...read.values()];
  const withGaps = (draft) => ({ ...draft, gaps: [...new Set([...codeGaps.map((g) => g.slice(0, 300)), ...draft.gaps])].slice(0, 6) });
  const show = (draft, evidenceOnly = false) => {
    const answer = buildVerifiedAnswer(withGaps(draft), session, events);
    if (evidenceOnly) answer.evidence_only = true;
    answers.add(answer);
    return answer;
  };
  // The demo still ends with verified evidence when the model cannot write.
  const evidenceOnly = (why) => {
    stats.evidenceOnly = true;
    show(evidenceDraft(sections, why, label), true);
    return { answered: true, stats };
  };

  let raw = null, problem = "";
  try {
    raw = await call("write", writeMessages(asked, sections, pairs), "Writing the answer");
  } catch (error) {
    // A timeout or refusal would very likely repeat, so no repair call for it.
    if (error.kind !== "parse") return evidenceOnly(error.message);
    problem = error.message;
  }
  const first = raw ? checkDraft(raw, validate) : { ok: false, problem };
  let answer = first.ok ? show(first.draft) : null;
  if (answer) {
    const failed = [...answer.claims.flatMap((c) => c.citations), ...answer.conflicts.flatMap((c) => [c.a, c.b])].filter((c) => !c.verified);
    if (!failed.length) return { answered: true, stats };
    problem = `These quotes are not in the section text: ${JSON.stringify(failed.map((c) => ({ source: c.source, section_id: c.section_id, quote: c.quote, status: c.verification })))}`;
  } else {
    problem = first.problem;
  }

  onStage("Fixing the answer (one repair call).");
  stats.repaired = true;
  try {
    const second = checkDraft(await call("repair", repairMessages(asked, sections, raw, problem), "Fixing the answer"), validate);
    if (second.ok) answer = show(second.draft);
    else problem = second.problem;
  } catch (error) {
    problem = error.message;
  }
  // A shown first answer stays, with its failed quotes marked.
  return answer ? { answered: true, stats } : evidenceOnly(`its reply could not be used. ${problem}`);
}

export function modeNote({ calls, fallback, evidenceOnly }) {
  return `Fast mode · ${calls} model ${calls === 1 ? "call" : "calls"}${fallback ? " · BM25 fallback used" : ""}`
    + (evidenceOnly ? " · the model did not finish, so only the verified sections are shown" : "");
}

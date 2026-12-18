// The shape of a submitted answer, shared by both modes: Agent mode's submit_answer tool
// takes it, and Fast mode checks its model's JSON against it.

export const SOURCE = { type: "string", minLength: 3, maxLength: 64, description: "A source id from RuleTrail's directory." };
export const SECTION = { type: "string", minLength: 1, maxLength: 64, description: "A section id from the source's tree. Never guess one." };
export const QUOTE = { type: "string", minLength: 12, maxLength: 600, description: "Words copied exactly from the section text." };
export const CITATION = { type: "object", additionalProperties: false, required: ["source", "section_id", "quote"],
  properties: { source: SOURCE, section_id: SECTION, quote: QUOTE } };
export const PROVISION = { type: "object", additionalProperties: false, required: ["source", "section_id"],
  properties: { source: SOURCE, section_id: SECTION } };
export const object = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });

export const ANSWER_SCHEMA = object({
  status: { type: "string", enum: ["answered", "partial", "not_found", "needs_clarification"] },
  summary: { type: "string", minLength: 10, maxLength: 800 },
  claims: { type: "array", maxItems: 12, items: object({
    text: { type: "string", minLength: 5, maxLength: 500 },
    citations: { type: "array", minItems: 1, maxItems: 4, items: CITATION } }) },
  conflicts: { type: "array", maxItems: 5, items: object({
    topic: { type: "string", minLength: 3, maxLength: 200 }, a: CITATION, b: CITATION }) },
  gaps: { type: "array", maxItems: 6, items: { type: "string", minLength: 3, maxLength: 300 } },
}, ["status", "summary", "claims", "conflicts", "gaps"]);

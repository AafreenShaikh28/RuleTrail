import { getOutline, readSection } from "./rulebook-data.js";
const outline = { name: "get_outline", description: "Read the rulebook's section outline (ids, titles, summaries). Call it first.", effect: "read",
  inputSchema: { type: "object", properties: {}, additionalProperties: false }, execute: () => getOutline() };
const read = { name: "read_section", description: "Read one section's exact text by id from website_get_outline.", effect: "read",
  inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string", minLength: 1, maxLength: 40 } } },
  execute: (args) => readSection(args.id) };
export function registerActions(actions) { actions.register(outline); actions.register(read); }

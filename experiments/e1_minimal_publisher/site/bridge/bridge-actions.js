// Public reads shared with every caller: the rulebook is public, so callerOrigins is "*".
import { getOutline, readSection } from "../rulebook-data.js";
const EVERY_SITE = ["*"];
export function registerActions(actions) {
  actions.register({ name: "get_outline", description: "Read the rulebook's section outline. Call it first.", effect: "read", availability: "bridge", callerOrigins: EVERY_SITE,
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, execute: () => getOutline() });
  actions.register({ name: "read_section", description: "Read one section's exact text by id.", effect: "read", availability: "bridge", callerOrigins: EVERY_SITE,
    inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string", minLength: 1, maxLength: 40 } } },
    execute: (args) => readSection(args.id) });
}

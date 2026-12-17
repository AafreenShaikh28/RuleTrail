// Reads shared with other agent sites through the action bridge. The rulebook is
// public, so every caller may read it ("*"). Nothing here writes or sees a visitor.
import { rulebookActions } from "../rulebook-actions.js";

export function registerActions(actions) {
  for (const action of rulebookActions({ availability: "bridge", callerOrigins: ["*"] })) actions.register(action);
}

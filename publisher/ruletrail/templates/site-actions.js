// This page's actions: the rulebook reads, for this site's own assistant.
import { rulebookActions } from "./rulebook-actions.js";

export function registerActions(actions) {
  for (const action of rulebookActions()) actions.register(action);
}

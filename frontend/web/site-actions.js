// RuleTrail's website_* tools for its agent network. agent-manifest.json loads this
// module through actions.module; only names in actions.agentTools reach the agents.
import { answers, broker, events, session } from "./src/app/app.js";
import { createRuletrailActions } from "./src/actions/ruletrailActions.js";

export function registerActions(registry) {
  for (const action of createRuletrailActions({ session, broker, answers, events })) registry.register(action);
}

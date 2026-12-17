// One shared state for the page: the source directory, consent, events, retrieval
// session and answers. site.js (UI) and site-actions.js (agent tools) both import it,
// so the tools and the UI always see the same session.
import { ConsentStore } from "../consent/consentStore.js";
import { ConsentBroker } from "../consent/consentBroker.js";
import { EventLog } from "../events/eventLog.js";
import { RetrievalSession } from "../retrieval/session.js";
import { AnswerStore } from "./answerStore.js";

async function loadSources() {
  // sources.json is RuleTrail's own directory, served from this origin.
  const response = await fetch(new URL("../../sources.json", import.meta.url), { credentials: "omit" });
  if (!response.ok) throw new Error(`sources.json answered HTTP ${response.status}`);
  return (await response.json()).sources;
}

export const sources = await loadSources();
export const consent = new ConsentStore();
export const broker = new ConsentBroker();
export const events = new EventLog();
export const answers = new AnswerStore();
export const session = new RetrievalSession({ sources, consent, events });

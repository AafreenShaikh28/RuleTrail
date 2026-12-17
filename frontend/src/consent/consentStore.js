// The visitor's decisions about which publisher origins RuleTrail may contact.
// Scope: this tab, until reload or "Forget decisions". Decisions are per ORIGIN
// (scheme + host + port), never per site name, and nothing is approved by default.

export class ConsentStore {
  constructor() {
    this.decisions = new Map(); // origin -> {decision: "approved"|"denied", reason, at}
    this.listeners = new Set();
  }

  static originOf(url) {
    return new URL(url).origin;
  }

  status(origin) {
    return this.decisions.get(origin)?.decision || "undecided";
  }

  isApproved(origin) {
    return this.status(origin) === "approved";
  }

  record(origin, decision, reason) {
    if (!["approved", "denied"].includes(decision)) throw new Error(`unknown consent decision ${decision}`);
    this.decisions.set(origin, { decision, reason, at: new Date().toISOString() });
    for (const listener of this.listeners) listener(origin, decision);
  }

  forgetAll() {
    this.decisions.clear();
    for (const listener of this.listeners) listener(null, "undecided");
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

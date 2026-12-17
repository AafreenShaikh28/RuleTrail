// Carries the visitor's per-origin choices from the consent dialog (site.js) to the
// request_source_access action. The runtime shows the dialog BEFORE execute runs, and
// shows one dialog at a time, so one pending slot is enough. If execute runs without a
// decision made in the dialog for these exact arguments, it fails closed.

export class ConsentBroker {
  constructor() {
    this.pending = null;
  }

  static keyOf(args) {
    return JSON.stringify({ sources: [...(args?.sources || [])].sort(), reason: args?.reason || "" });
  }

  // Called by the dialog when the visitor presses a button.
  decide(args, approvedSourceIds, deniedSourceIds) {
    this.pending = { key: ConsentBroker.keyOf(args), approved: [...approvedSourceIds], denied: [...deniedSourceIds] };
  }

  // Called by the action. Returns the decision once, or null.
  take(args) {
    const decision = this.pending;
    this.pending = null;
    if (!decision || decision.key !== ConsentBroker.keyOf(args)) return null;
    return decision;
  }
}

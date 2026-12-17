// Structured record of what actually happened, in order. The tree map, the replay
// timeline and exports are all drawn from this log; nothing is animated without an event.

export class EventLog {
  constructor() {
    this.events = [];
    this.listeners = new Set();
    this.startedAt = Date.now();
  }

  add(type, fields = {}) {
    const event = { seq: this.events.length + 1, t: Date.now() - this.startedAt, type, ...fields };
    this.events.push(event);
    for (const listener of this.listeners) listener(event);
    return event;
  }

  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Events of the latest question only (from its question_started event).
  currentQuestion() {
    const start = this.events.map((e) => e.type).lastIndexOf("question_started");
    return start === -1 ? [] : this.events.slice(start);
  }

  toJSON() {
    return { format: "ruletrail-events/1", events: this.events };
  }
}

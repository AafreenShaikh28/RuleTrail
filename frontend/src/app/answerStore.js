// Holds answers that passed through submit_answer (re-verified in code), for the UI.
export class AnswerStore {
  constructor() {
    this.answers = [];
    this.listeners = new Set();
  }

  add(answer) {
    this.answers.push(answer);
    for (const listener of this.listeners) listener(answer);
  }

  latest() {
    return this.answers[this.answers.length - 1] || null;
  }

  onAnswer(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

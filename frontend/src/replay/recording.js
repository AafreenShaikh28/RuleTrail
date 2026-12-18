// Recorded runs: a real run's export, replayed without a model key.
//
// A recording is the answer card's "Export JSON" file (format ruletrail-answer/1: answer
// and events) with one more block, added when it is saved:
//   recording: { model, router_host, recorded_at, mode }
// The block is optional, so every older export still loads. Nothing here holds or reads a
// key: the router is kept as its host name only.

export const ANSWER_FORMAT = "ruletrail-answer/1";
export const INDEX_FORMAT = "ruletrail-recordings/1";
export const SCRIPTED_MODEL = "ruletrail-scripted-test";

const text = (value, max = 300) => (typeof value === "string" ? value.slice(0, max) : "");

// The recording block for an answer made just now with these settings.
export function recordingInfo({ model, router, mode, at = new Date() }) {
  let host = "";
  try { host = new URL(router).host; } catch {}
  return { model: text(model, 120), router_host: host, recorded_at: at.toISOString(), mode: mode === "agent" ? "agent" : "fast" };
}

// Add the block to an export made by answerToJSON.
export function withRecording(exportJson, info) {
  const data = JSON.parse(exportJson);
  return JSON.stringify({ ...data, recording: info }, null, 2);
}

// Only answers from a real model may become recordings: never the test router's.
export function canSaveAsRecording(answer, info) {
  if (!answer || !info?.model) return false;
  if (info.model === SCRIPTED_MODEL || /scripted/i.test(info.model)) return false;
  if (/^\(Scripted test/.test(answer.summary || "")) return false;
  return true;
}

// Read a recording or a plain export. Throws with a readable reason when it is neither.
export function parseRecording(input) {
  const data = typeof input === "string" ? JSON.parse(input) : input;
  if (!data || data.format !== ANSWER_FORMAT) throw new Error(`Not a RuleTrail answer file (expected format ${ANSWER_FORMAT}).`);
  const answer = data.answer;
  if (!answer || !Array.isArray(answer.claims) || !Array.isArray(answer.conflicts) || !Array.isArray(answer.gaps)) {
    throw new Error("The file has no answer with claims, conflicts and gaps.");
  }
  if (!Array.isArray(data.events)) throw new Error("The file has no event list.");
  const r = data.recording;
  const recording = r && typeof r === "object"
    ? { model: text(r.model, 120) || "model not recorded", router_host: text(r.router_host, 200), recorded_at: text(r.recorded_at, 40), mode: r.mode === "agent" ? "agent" : "fast" }
    : null;
  return { answer, events: data.events.filter((e) => e && typeof e.type === "string"), recording };
}

// What the replay button should do with recordings/index.json.
export function replayChoices(index) {
  const list = index?.format === INDEX_FORMAT && Array.isArray(index.recordings)
    ? index.recordings.filter((r) => r && typeof r.file === "string" && /^[A-Za-z0-9._-]+\.json$/.test(r.file))
    : [];
  return { show: list.length > 0, single: list.length === 1 ? list[0] : null, list };
}

// Replay the recorded events through the live event log, so the trail, the map and
// "How we got this" draw them with their usual code. seq and t are the log's own.
export function replayEvents(events, recorded) {
  for (const { seq, t, type, ...fields } of recorded) events.add(type, { ...fields, recorded: true });
}

// "Recorded run · <model> · <date> · not generated now"
export function recordingLabel(recording) {
  const date = (recording?.recorded_at || "").slice(0, 10) || "date not recorded";
  return `Recorded run · ${recording?.model || "model not recorded"} · ${date} · not generated now`;
}

// Read the sections the pick step named. Models often write an id almost right ("§1.3",
// "state:s1.3"), so the usual near misses are understood. An id is accepted only if it
// exists in the outline of an allowed source; nothing is guessed beyond that.

export const MAX_PICKS = 12;
const MAX_REJECTED = 5, MAX_SHOWN = 40;

const trimmed = (value) => (typeof value === "string" ? value.trim() : "");
const missing = (value) => value === undefined || value === null || (typeof value === "string" && !value.trim());

// "state: §1.3" -> {name: "state", id: "1.3"}; "Section 1.3" -> {name: "", id: "1.3"}
function split(value) {
  const match = value.match(/^(.*?)[\s:/]*(?:§\s*|\bsection\s+)?([^\s:/§]+)$/i);
  return match ? { name: match[1].trim(), id: match[2] } : null;
}

// A source by id, or by label or level in any case. Every source in the directory counts,
// allowed or not, so a name never slides from a denied source to an allowed one.
function findSource(name, session) {
  if (session.sources.has(name)) return name;
  const wanted = name.toLowerCase();
  const found = [...session.sources.values()].filter((s) => [s.id, s.label, s.level].some((v) => v?.toLowerCase() === wanted));
  return found.length === 1 ? found[0].id : null;
}

function findSection(source, id, session) {
  const nodes = session.indexes.get(source)?.nodes;
  return [id, ...(/^\d/.test(id) ? [`s${id}`] : [])].find((candidate) => nodes?.has(candidate)) || null;
}

function normalize(pick, session, allowed) {
  if (!pick || typeof pick !== "object") return null;
  const names = [], ids = [];
  if (!missing(pick.source)) {
    const value = trimmed(pick.source);
    const whole = findSource(value, session);
    const parts = whole ? null : split(value);
    if (!whole && !parts?.name) return null;
    names.push(whole || findSource(parts.name, session));
    if (parts) ids.push(parts.id);
  }
  if (!missing(pick.section_id)) {
    const parts = split(trimmed(pick.section_id));
    if (!parts) return null;
    if (parts.name) names.push(findSource(parts.name, session));
    ids.push(parts.id);
  }
  // A name that is no source, or two that disagree, is not a missing source.
  if (!ids.length || names.includes(null) || new Set(names).size > 1) return null;
  const candidates = (names.length ? [names[0]] : allowed).filter((source) => allowed.includes(source));
  const hits = candidates.map((source) => ({ source, found: ids.map((id) => findSection(source, id, session)) }))
    .filter(({ found }) => found[0] && found.every((id) => id === found[0]));
  return hits.length === 1 ? { ...pick, source: hits[0].source, section_id: hits[0].found[0] } : null;
}

const shown = (value) => (["string", "number"].includes(typeof value) ? String(value).slice(0, MAX_SHOWN) : "");

// Returns {picks, rejected}. rejected: what the model wrote for the first few entries that
// could not be read as a section, for the trail.
export function validPicks(reply, session, allowed) {
  const picks = new Map(), rejected = [];
  for (const entry of Array.isArray(reply?.sections) ? reply.sections : []) {
    const pick = normalize(entry, session, allowed);
    if (pick) {
      const key = `${pick.source}:${pick.section_id}`;
      if (!picks.has(key)) picks.set(key, pick);
    } else {
      rejected.push(typeof entry === "string" ? { source: "", section_id: shown(entry) } : { source: shown(entry?.source), section_id: shown(entry?.section_id) });
    }
  }
  return { picks: [...picks.values()].slice(0, MAX_PICKS), rejected: rejected.slice(0, MAX_REJECTED) };
}

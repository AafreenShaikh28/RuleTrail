// Canonical section text and its SHA-256 hash, computed with Web Crypto.
// Mirrors publisher/ruletrail/hashing/__init__.py exactly; both are tested against
// shared/fixtures/hash_vectors.json.
//
// Rule: NFC; CRLF and CR -> LF; strip trailing spaces/tabs on each line;
// strip leading/trailing newlines; UTF-8; SHA-256 lowercase hex.

export function canonicalText(text) {
  if (typeof text !== "string") {
    throw new TypeError(`section text must be a string, not ${typeof text}`);
  }
  const normalized = text.normalize("NFC").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n").map((line) => line.replace(/[ \t]+$/, ""));
  return lines.join("\n").replace(/^\n+|\n+$/g, "");
}

export async function sectionHash(text) {
  const bytes = new TextEncoder().encode(canonicalText(text));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

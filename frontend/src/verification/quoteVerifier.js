// Deterministic quote verification. The model never verifies its own quotes.
//
// verifyQuote(quote, sectionText) returns one of:
//   exact      the quote appears character for character in the section text
//   normalized it appears once whitespace runs and quotation-mark styles are made
//              uniform on both sides (“ ” „ « » → ", ‘ ’ ‚ → '); nothing else differs
//   not_found  anything else: other wording, other case, ellipses, paraphrase
//   invalid    empty or shorter than MIN_QUOTE_CHARS after normalization
// The original quote is always returned unchanged, with offsets into the original
// section text when found, so the UI can show and highlight exactly what matched.

export const MIN_QUOTE_CHARS = 12;

const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u00AB\u00BB\u2033]/g;
const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032]/g;
const ENCLOSING = /^["'\u201C\u201D\u2018\u2019\u00AB\u00BB]+|["'\u201C\u201D\u2018\u2019\u00AB\u00BB]+$/g;

function normalizeChar(ch) {
  return ch.replace(DOUBLE_QUOTES, '"').replace(SINGLE_QUOTES, "'");
}

// Normalize text and keep, for each normalized character, its index in the input.
export function normalizeWithMap(text) {
  const chars = [];
  const map = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (chars.length && chars[chars.length - 1] !== " ") {
        chars.push(" ");
        map.push(i);
      }
      continue;
    }
    chars.push(normalizeChar(ch));
    map.push(i);
  }
  if (chars[chars.length - 1] === " ") {
    chars.pop();
    map.pop();
  }
  return { text: chars.join(""), map };
}

export function verifyQuote(quote, sectionText) {
  if (typeof quote !== "string" || typeof sectionText !== "string") {
    return { status: "invalid", quote, reason: "quote and section text must be strings" };
  }
  const original = quote;
  const trimmed = quote.normalize("NFC").trim().replace(ENCLOSING, "").trim();
  const section = sectionText.normalize("NFC");
  const normalizedQuote = normalizeWithMap(trimmed).text;
  if (normalizedQuote.length < MIN_QUOTE_CHARS) {
    return { status: "invalid", quote: original, reason: `quotes must be at least ${MIN_QUOTE_CHARS} characters` };
  }

  const exactAt = section.indexOf(trimmed);
  if (exactAt !== -1) {
    return { status: "exact", quote: original, start: exactAt, end: exactAt + trimmed.length,
      matched_text: section.slice(exactAt, exactAt + trimmed.length) };
  }

  const normalizedSection = normalizeWithMap(section);
  const at = normalizedSection.text.indexOf(normalizedQuote);
  if (at === -1) {
    return { status: "not_found", quote: original, reason: "the words do not appear in the section text" };
  }
  const start = normalizedSection.map[at];
  const end = normalizedSection.map[at + normalizedQuote.length - 1] + 1;
  return { status: "normalized", quote: original, start, end, matched_text: section.slice(start, end),
    note: "matches after making whitespace and quotation marks uniform" };
}

export function isVerified(result) {
  return result.status === "exact" || result.status === "normalized";
}

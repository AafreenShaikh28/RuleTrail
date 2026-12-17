import { test } from "node:test";
import assert from "node:assert/strict";
import { isVerified, verifyQuote } from "../src/verification/quoteVerifier.js";

const SECTION = "A cottage food operation may make direct sales at farmers markets, weekend markets, temporary\nevents and roadside stands within the Commonwealth. The term \u201Ccottage food\u201D is defined in Section 1.2.";

test("exact quote with offsets", () => {
  const r = verifyQuote("may make direct sales at farmers markets", SECTION);
  assert.equal(r.status, "exact");
  assert.equal(SECTION.slice(r.start, r.end), "may make direct sales at farmers markets");
});

test("line breaks and double spaces in the source still match, marked normalized", () => {
  const r = verifyQuote("weekend markets, temporary  events and roadside stands", SECTION);
  assert.equal(r.status, "normalized");
  assert.equal(r.matched_text, "weekend markets, temporary\nevents and roadside stands");
});

test("straight quotes match curly quotes, marked normalized", () => {
  const r = verifyQuote('The term "cottage food" is defined', SECTION);
  assert.equal(r.status, "normalized");
});

test("enclosing quotation marks added by a model are ignored", () => {
  assert.equal(verifyQuote("\u201Cmay make direct sales at farmers markets\u201D", SECTION).status, "exact");
});

test("a paraphrase is not accepted", () => {
  assert.equal(verifyQuote("may sell directly at farmers markets", SECTION).status, "not_found");
});

test("case differences are not accepted", () => {
  assert.equal(verifyQuote("May Make Direct Sales at farmers markets", SECTION).status, "not_found");
});

test("an ellipsis joining two fragments is not accepted", () => {
  assert.equal(verifyQuote("may make direct sales ... roadside stands", SECTION).status, "not_found");
});

test("one changed character fails", () => {
  assert.equal(verifyQuote("The fee is $45 for a single event", "The fee is $46 for a single event.").status, "not_found");
});

test("too-short and non-string quotes are invalid, never verified", () => {
  assert.equal(verifyQuote("markets", SECTION).status, "invalid");
  assert.equal(verifyQuote(undefined, SECTION).status, "invalid");
  assert.equal(isVerified(verifyQuote("markets", SECTION)), false);
});

test("the original quote is preserved unchanged", () => {
  const quote = "  \u201Cmay make direct sales at farmers markets\u201D ";
  assert.equal(verifyQuote(quote, SECTION).quote, quote);
});

test("unicode: NFD quote matches NFC section", () => {
  assert.equal(verifyQuote("Cafe\u0301 vendors must register", "All Caf\u00e9 vendors must register.").status, "exact");
});

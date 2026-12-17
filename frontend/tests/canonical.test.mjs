import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalText, sectionHash } from "../src/verification/canonical.js";

const vectors = JSON.parse(readFileSync(new URL("../../shared/fixtures/hash_vectors.json", import.meta.url))).vectors;

for (const v of vectors) {
  test(`canonical vector: ${v.name}`, async () => {
    assert.equal(canonicalText(v.input), v.canonical);
    assert.equal(await sectionHash(v.input), v.sha256);
  });
}

test("NFD and NFC spellings hash the same", async () => {
  assert.equal(await sectionHash("Cafe\u0301"), await sectionHash("Caf\u00e9"));
});

test("a one-character edit changes the hash", async () => {
  assert.notEqual(await sectionHash("Fee is $25."), await sectionHash("Fee is $26."));
});

test("non-string input is refused, not coerced", () => {
  assert.throws(() => canonicalText(undefined), TypeError);
});

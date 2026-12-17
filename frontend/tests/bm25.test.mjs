import test from "node:test";
import assert from "node:assert/strict";
import { Bm25Index, tokenize } from "../src/retrieval/bm25.js";

const docs = [
  { source: "a", section_id: "s1", title: "Registration Fee", text: "The registration fee is $35 for each calendar year." },
  { source: "a", section_id: "s2", title: "Pets", text: "Pets must be kept out of the kitchen." },
  { source: "b", section_id: "s1", title: "Hours", text: "A market may operate from 7:00 a.m. to 8:00 p.m." },
];

test("tokenize lowercases, drops stopwords and folds simple plurals", () => {
  assert.deepEqual(tokenize("The Markets and the Fees"), ["market", "fee"]);
});

test("search ranks the matching section first and omits non-matches", () => {
  const index = new Bm25Index(docs);
  const results = index.search("What is the registration fee?");
  assert.equal(results[0].section_id, "s1");
  assert.equal(results[0].source, "a");
  assert.ok(results.every((r) => r.score > 0));
  assert.equal(index.search("pets kitchen").length, 1);
});

test("a query with no known words returns nothing", () => {
  assert.deepEqual(new Bm25Index(docs).search("insurance"), []);
});

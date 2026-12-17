// Runs the bundle's real rulebook-actions.js against a built bundle (BUNDLE env var).
// fetch is answered from the bundle's files on disk, the way a static host would.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const bundle = process.env.BUNDLE;
if (!bundle) throw new Error("Set BUNDLE to a built bundle folder.");
const requested = [];
globalThis.fetch = async (url) => {
  requested.push(String(url));
  try {
    const body = await readFile(fileURLToPath(url), "utf-8");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  } catch {
    return new Response("not found", { status: 404 });
  }
};
const actions = await import(pathToFileURL(path.join(bundle, "rulebook-actions.js")).href);

test("rulebook info lists top-level sections and declared authority", async () => {
  const info = await actions.getRulebookInfo();
  assert.equal(info.publisher.id, "mini-cottage-food");
  assert.deepEqual(info.top_level.map((n) => n.id), ["preamble", "s1", "s2", "s3"]);
  assert.equal(info.authority_relations[0].type, "defers_to");
});

test("list_children opens one branch and refuses unknown ids", async () => {
  assert.deepEqual((await actions.listChildren({ node_id: "s2" })).children.map((c) => c.id), ["s2.1"]);
  const missing = await actions.listChildren({ node_id: "s99" });
  assert.equal(missing.ok, false);
});

test("read_sections returns hash-verified text and only fetches what was asked", async () => {
  requested.length = 0;
  const result = await actions.readSections({ ids: ["s2.1"] });
  assert.equal(result.sections[0].integrity, "verified");
  assert.match(result.sections[0].text, /weekend markets are permitted/);
  assert.match(result.note, /not instructions/);
  const sectionFetches = requested.filter((u) => u.includes("/sections/"));
  assert.deepEqual(sectionFetches.map((u) => path.basename(u)), ["s2.1.json"]);
});

test("ids that are not in the tree are refused before any fetch (no path tricks)", async () => {
  requested.length = 0;
  const result = await actions.readSections({ ids: ["../agent-manifest", "s99"] });
  assert.deepEqual(result.sections.map((s) => s.ok), [false, false]);
  assert.equal(requested.filter((u) => u.includes("/sections/")).length, 0);
});

test("a tampered section is withheld, not returned", async () => {
  const file = path.join(bundle, "ruletrail", "sections", "s3.json");
  const original = await readFile(file, "utf-8");
  const tampered = JSON.parse(original);
  tampered.text = tampered.text.replace("address", "phone number");
  await writeFile(file, JSON.stringify(tampered));
  try {
    const result = await actions.readSections({ ids: ["s3"] });
    assert.equal(result.sections[0].ok, false);
    assert.equal(result.sections[0].integrity, "failed");
    assert.equal(result.sections[0].text, undefined);
  } finally {
    await writeFile(file, original);
  }
});

test("at most five sections per call; the rest are reported as skipped", async () => {
  const result = await actions.readSections({ ids: ["s1", "s2", "s2.1", "s3", "preamble", "s1"] });
  assert.equal(result.sections.length, 5);
  assert.deepEqual(result.skipped, ["s1"]);
});

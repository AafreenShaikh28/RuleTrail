// Score retrieval against eval/questions.json.
//
//   node eval/evaluate.mjs --baseline [--k 5]          BM25 over every section of every source
//   node eval/evaluate.mjs --run eval/runs/<name>.json  a RuleTrail run (see below)
//   add --out eval/results/<name>.json to save the scores
//
// A RuleTrail run file is {"model": "...", "answers": {"q01": <exported answer JSON>, ...}}
// where each answer is what the answer card's "Export JSON" writes (format ruletrail-answer/1).
// Metrics per question, then averaged:
//   recall      share of gold sections retrieved (baseline: in the top k; RuleTrail: cited with a verified quote)
//   all_gold    1 if every gold section was retrieved
//   precision   share of retrieved sections that are gold (answerable questions only)
//   conflict    1 if both provisions of the expected conflict were retrieved (and, for RuleTrail,
//               reported with the expected authority outcome)
//   abstained   for unanswerable questions: 1 if the system said not_found instead of answering
//   fetched     sections downloaded from publishers to answer

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Bm25Index } from "../frontend/src/retrieval/bm25.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback = null) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const SET = JSON.parse(fs.readFileSync(path.join(ROOT, "eval/questions.json"), "utf8"));
const SOURCE_OF = SET.sources; // short name -> source id
const SHORT_OF = Object.fromEntries(Object.entries(SOURCE_OF).map(([k, v]) => [v, k]));
const key = (source, sectionId) => `${SHORT_OF[source] || source}:${sectionId}`;

// Every section with text, from the built bundles: what a keyword baseline must download.
export function loadCorpus() {
  const docs = [];
  for (const short of Object.keys(SOURCE_OF)) {
    const dir = path.join(ROOT, "publishers", short, "dist/ruletrail/sections");
    if (!fs.existsSync(dir)) throw new Error(`Missing ${dir}. Run scripts/build_demo.sh first.`);
    for (const file of fs.readdirSync(dir)) {
      const s = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      if (s.text.trim()) docs.push({ source: SOURCE_OF[short], section_id: s.id, title: s.title, text: s.text });
    }
  }
  return docs;
}

function score(question, retrieved, extra = {}) {
  const gold = new Set(question.gold);
  const got = [...new Set(retrieved)];
  const hits = got.filter((k) => gold.has(k));
  const row = { id: question.id, type: question.type, retrieved: got, gold: question.gold, fetched: extra.fetched ?? null };
  if (question.answerable) {
    row.recall = gold.size ? hits.length / gold.size : 1;
    row.all_gold = hits.length === gold.size ? 1 : 0;
    row.precision = got.length ? hits.length / got.length : 0;
  } else {
    row.abstained = extra.abstained ? 1 : 0;
  }
  if (question.conflict) {
    const both = got.includes(question.conflict.a) && got.includes(question.conflict.b);
    row.conflict = both && (extra.outcomes === undefined || extra.outcomes.includes(question.conflict.outcome)) ? 1 : 0;
  }
  return row;
}

function baseline(k) {
  const corpus = loadCorpus();
  const index = new Bm25Index(corpus);
  return {
    system: `BM25 keyword baseline (top ${k}, every section downloaded)`,
    rows: SET.questions.map((q) => score(q, index.search(q.question, { limit: k }).map((r) => key(r.source, r.section_id)),
      { fetched: corpus.length, abstained: false })),
  };
}

function ruletrailRun(file) {
  const run = JSON.parse(fs.readFileSync(file, "utf8"));
  return {
    system: `RuleTrail (${run.model || "model not recorded"})`,
    rows: SET.questions.map((q) => {
      const exported = run.answers[q.id];
      if (!exported) return { ...score(q, []), missing: true };
      const answer = exported.answer || exported;
      const cited = answer.claims.flatMap((c) => c.citations.filter((x) => x.verified).map((x) => key(x.source, x.section_id)));
      const conflictSides = answer.conflicts.flatMap((c) => [c.a, c.b].filter((x) => x.verified).map((x) => key(x.source, x.section_id)));
      return score(q, [...cited, ...conflictSides], {
        fetched: answer.sections_read?.length ?? null,
        abstained: answer.status === "not_found" || (answer.claims.length === 0 && answer.status !== "answered"),
        outcomes: answer.conflicts.map((c) => c.authority?.outcome),
      });
    }),
  };
}

function summarize(rows) {
  const mean = (values) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);
  const of = (field, filter = () => true) => mean(rows.filter((r) => r[field] !== undefined && r[field] !== null && filter(r)).map((r) => r[field]));
  return {
    questions: rows.length,
    recall: of("recall"), all_gold: of("all_gold"), precision: of("precision"),
    conflict_found: of("conflict"), abstained_when_unanswerable: of("abstained"),
    mean_sections_fetched: of("fetched"),
    by_type: Object.fromEntries([...new Set(rows.map((r) => r.type))].map((t) => [t, { recall: of("recall", (r) => r.type === t), n: rows.filter((r) => r.type === t).length }])),
  };
}

function main() {
  const k = Number(arg("--k", "5"));
  const result = process.argv.includes("--baseline") ? baseline(k) : arg("--run") ? ruletrailRun(arg("--run")) : null;
  if (!result) { console.error("Use --baseline or --run <file>."); process.exit(2); }
  const summary = summarize(result.rows);
  const fmt = (v) => (v === null ? "n/a" : v.toFixed(2));
  console.log(result.system);
  for (const r of result.rows) {
    console.log(`${r.id} ${r.type.padEnd(9)} ${r.recall !== undefined ? `recall ${fmt(r.recall)} precision ${fmt(r.precision)}` : `abstained ${r.abstained}`}${r.conflict !== undefined ? ` conflict ${r.conflict}` : ""}  [${r.retrieved.slice(0, 5).join(" ")}]`);
  }
  console.log(JSON.stringify(summary, null, 2));
  const out = arg("--out");
  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ system: result.system, k, when: new Date().toISOString(), summary, rows: result.rows }, null, 2));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();

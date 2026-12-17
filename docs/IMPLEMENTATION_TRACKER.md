# Implementation tracker

Statuses: NOT STARTED · IN PROGRESS · BLOCKED · TESTING · COMPLETE.
"COMPLETE" means its tests ran and passed on the date given; results are quoted, not summarized from memory.

Priority order if time runs short (from the brief): CLI → spec compliance → federated retrieval → deterministic verification → UI features.

## Phase 0 — Inspection and research

| # | Task | Files | Status | Tests / evidence |
| --- | --- | --- | --- | --- |
| 0.1 | Inspect workspace and environment | — | COMPLETE | Folder was empty (only `.agents/` skill files). Python 3.13.1, Node 22.19.0, npm 11.16, uv, Chrome present. No `gh`. The enclosing git repo is the home directory, so RuleTrail has its own repo. |
| 0.2 | Read spec 0.3, conformance check, agentify skill, runtime | `docs/RESEARCH.md` | COMPLETE | Findings in RESEARCH §1. |
| 0.3 | PageIndex review (license, deps, model needs) | `docs/RESEARCH.md` | COMPLETE | MIT; MD tree needs no model; PDF path needs an LLM. |
| 0.4 | Papers (17 verified on arXiv) | `docs/RESEARCH.md` | COMPLETE | Titles and first authors checked on arxiv.org abstract pages, 2026-12-17. |
| 0.5 | Architecture | `docs/ARCHITECTURE.md` | COMPLETE (proposed) | Validated by E1 so far. |
| 0.6 | Vendor runtime unchanged with provenance | `vendor/agentify-website/` | COMPLETE | Commit `295c757`, Apache-2.0. |

## Phase 1 — De-risking experiments

| # | Experiment | Status | Result |
| --- | --- | --- | --- |
| E1 | Smallest conforming publisher: 2 agents, 2 site actions over `tree.json`, bridge shares reads with `*` | COMPLETE | `build_network.mjs`: OK (1 expected WARNING: no CRUSE). `check_site.mjs http://127.0.0.1:8090/ --local-site --scripted-only` → **Result: PASS** (M1–M5, L1, N1–N12, F1, R1, P1, P3, P5, P6 PASS; P2 INFO skipped; P4 INFO no irreversible action). 2026-12-17. |
| E2 | Consent scope: do fetches inside a site action trigger runtime consent? Does an `irreversible` action pause the 90 s clock and show our dialog? | NOT STARTED | Code reading says: no runtime consent for action fetches; `askVisitor` pauses the clock. Needs a browser run. |
| E3 | Hash parity: Python canonicalization vs browser Web Crypto on shared vectors (NFC, CRLF, trailing spaces, emoji, curly quotes) | NOT STARTED | — |
| E4 | Peer loading across two local origins: frontend network calls E1's network; bridge reads run on E1's origin; decline path | NOT STARTED | — |
| E5 | Real-model tool-calling reliability for 4-agent run within 24 calls / 90 s | BLOCKED | Needs a model key from the user (Otari recommended). |
| E6 | PageIndex adapter on a Markdown file | NOT STARTED | Optional; PageIndex not installed. |

## Phase 2 — Publisher CLI (`publisher/`)

| # | Task | Status |
| --- | --- | --- |
| 2.1 | Package skeleton, `ruletrail build/validate` commands, config schema (YAML) | NOT STARTED |
| 2.2 | Markdown parser → sections with heading paths | NOT STARTED |
| 2.3 | PDF parser (pypdf) → pages → numbered-heading detection → sections with page ranges | NOT STARTED |
| 2.4 | Tree builder + stable section ids | NOT STARTED |
| 2.5 | Canonical text + SHA-256 (shared vectors) | NOT STARTED |
| 2.6 | Reference extractor (internal, external, unresolved, confidence) | NOT STARTED |
| 2.7 | Authority + publisher metadata | NOT STARTED |
| 2.8 | Bundle writer: agent files, bridge, runtime copy, index.html, `_headers` | NOT STARTED |
| 2.9 | `ruletrail validate` (files, schemas, hashes, ids, pages, refs, network build check) | NOT STARTED |
| 2.10 | Optional PageIndex adapter | NOT STARTED |

## Phase 3–8

| Phase | Deliverable | Status |
| --- | --- | --- |
| 3 | Single publisher end-to-end (frontend answers from one publisher, verified quotes, PDF page nav) | NOT STARTED |
| 4 | Four-agent network, budgets, event log, structured evidence | NOT STARTED |
| 5 | Three origins, consent, cross-rulebook refs, authority | NOT STARTED |
| 6 | Tree map, citation→PDF, conflict radar, replay, battle mode | NOT STARTED |
| 7 | Test suites, malicious sources, evaluation (20+ questions) | NOT STARTED |
| 8 | Deployment (needs hosting account), submission package | BLOCKED (hosting choice) |

## Open questions for the user

1. A model key for live tests and for the conformance check's P2 real request (`CONFORMANCE_OTARI_API_KEY`). Never paste it in chat; set it as an environment variable.
2. Hosting for four origins (Netlify, Cloudflare Pages or GitHub Pages; GitHub Pages sends `Access-Control-Allow-Origin: *` by default).

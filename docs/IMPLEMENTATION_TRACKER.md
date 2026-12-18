# Implementation status

What exists, checked against the code and tests on branch `submission-prep`.

- **Done:** built, with the test that proves it.
- **Needs real-model run:** built, but only a run with a real model can show it works or produce its numbers.
- **Not built** and **Dropped** mean what they say.

How to run the suites:

```bash
node --test frontend/tests/*.test.mjs
(cd publisher && .venv/bin/python -m pytest -q)   # also runs publisher/tests/js/ against a built bundle
node scripts/e2e/run_e2e.mjs                      # browser test, scripted test router (not a model)
```

## Publisher CLI (`publisher/`)

| Feature | Status | Proof |
| --- | --- | --- |
| Config (`publisher.yaml`) loading and checks | Done | `publisher/tests/test_config.py` |
| Markdown parser: sections with heading paths | Done | `test_markdown_parser.py` |
| PDF parser: pages, numbered headings, page ranges | Done | `test_pdf_parser.py` |
| Tree builder with stable section ids | Done | `test_tree_builder.py` |
| Canonical text and SHA-256, identical in Python and the browser | Done | `test_hashing.py` and `frontend/tests/canonical.test.mjs`, both on `shared/fixtures/hash_vectors.json` |
| Cross-reference extraction (internal, external, unresolved) | Done | `test_reference_extractor.py` |
| Bundle writer (agent files, bridge, runtime copy, page, `_headers`) and `ruletrail validate` | Done | `test_bundle.py` (incl. tampering detection) |
| Publisher site actions in the browser bundle | Done | `publisher/tests/js/rulebook_actions.test.mjs` (run by `test_bundle.py`) |
| Three synthetic demo publishers | Done | `test_demo_corpus.py`; `scripts/build_demo.sh` validates all three |
| PageIndex adapter | Not built | Optional; Markdown and PDF parsers cover the demo |

## RuleTrail frontend (`frontend/`)

| Feature | Status | Proof |
| --- | --- | --- |
| Guarded fetch: approved origins only, no credentials, no redirects, size and type checks | Done | `guardedFetch.test.mjs` |
| Per-origin consent, fail closed | Done | `actions.test.mjs`, `session.test.mjs`; browser test scenarios B (allow none) and C (Escape) |
| Retrieval session: index, sections, hash checks, budget, references | Done | `session.test.mjs` |
| Quote verification | Done | `quoteVerifier.test.mjs` |
| Declared authority for conflicts | Done | `authority.test.mjs` |
| Agent tools and in-code re-verification of submitted answers | Done | `actions.test.mjs` |
| Agent mode: four agents in the reference runtime | Done (scripted) | Browser test scenario A, with the scripted test router |
| Fast mode pipeline (pick, read, conflict candidates, write, one repair, BM25 fallback, evidence-only) | Done (scripted) | `fast.test.mjs`, `conflictCandidates.test.mjs`; browser test scenario D |
| Model key goes only to the router, never to publishers, logs or exports | Done | `fast.test.mjs`; browser test key and credential checks |
| Answer card, retrieval map, "How we got this", trail | Done | `mapState.test.mjs`, `howStrip.test.mjs`; browser test scenarios A and D |
| JSON and Markdown export | Done | Browser test scenario A |
| Replay a recorded run, re-verified live | Done (test fixture) | `replay.test.mjs`; browser test scenario E |
| Shipped recordings from a real model | Needs real-model run | `frontend/web/recordings/README.md` says how to make one |
| Agent mode and Fast mode with a real model within the time limits | Needs real-model run | — |
| Partner librarians (spec peer loading, path A) called by the navigator | Needs real-model run | Publisher bridges pass the conformance check; only a model decides to call them |

## Evaluation (`eval/`)

| Feature | Status | Proof |
| --- | --- | --- |
| 24-question set and scorer | Done | `eval/questions.json`, `eval/evaluate.mjs` |
| BM25 baseline results | Done | `eval/results/baseline_bm25_k5.json` |
| Fast mode runner | Done | `frontend/tests/runFast.eval.test.mjs` (fake router, scored end to end) |
| RuleTrail results with a real model | Needs real-model run | `node eval/run_fast.mjs`, then `eval/evaluate.mjs --run` |

## Conformance and delivery

| Feature | Status | Proof |
| --- | --- | --- |
| Official conformance check on all four local sites | Done | `conformance/check_site.mjs <url> --local-site --scripted-only` from agentic-web commit `0cd82ff`, 2026-12-18: Result: PASS on `127.0.0.1:8080`, `localhost:8081`, `[::1]:8082` and `127.0.0.1:8083` (only warning: S2, no HTTPS locally). The frontend is driven through its `data-agent-check` marks. A real-model request (P2) was not run. |
| Saved conformance reports in `docs/conformance/` | Not built | README has a TODO |
| Public hosting of the four sites | Not built | Needs a hosting account |

## Dropped

| Idea | Why |
| --- | --- |
| "Battle mode" page (keyword baseline vs RuleTrail side by side) | The comparison is in the evaluation instead |
| PDF.js citation viewer | "Open source" opens the publisher's PDF at the cited page in the browser's own viewer |

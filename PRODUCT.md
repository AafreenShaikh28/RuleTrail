# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: judges of the Open Agentic Web Challenge, evaluating whether RuleTrail's mechanism works and is understandable in a short demo. They need to see, at a glance, which publisher sites were contacted with consent, which sections were read, which quotes were verified, and where rulebooks conflict.

Secondary (the product's intended real use): people with a practical rule question that spans several jurisdictions, such as a home baker asking whether they can sell bread at a city weekend market.

## Product Purpose

RuleTrail answers a question across rulebooks published by independent sites (state, county, city). Browser-side agents read only the sections they need, and every quote is checked against the publisher's own hash-verified text. Success means a judge can trust and follow every step: what was fetched, from whom, and why each claim is or is not verified.

## Positioning

Proof over prose: every claim is backed by an exact, hash-checked quote from the publisher's own site, or it is visibly marked unverified.

## Operating Context

- A single page (frontend/web) beside three independently hosted publisher sites, each a conforming Open Agentic Web agent site.
- Visitors bring their own model key (BYOK); the key goes only to the model router, never to publishers.
- Demonstrated live to judges; conformance checked with the official checker.

## Capabilities and Constraints

- Per-origin consent before any publisher fetch; nothing is pre-approved.
- Retrieval map (live tree walk), retrieval trail with replay, answer card with verified and unverified claims, conflict radar showing publisher-declared authority, gaps, and JSON/Markdown/print export.
- Citations open the publisher's own file in the browser's viewer: a PDF at the cited page, or the rulebook page at the section.
- Two ways to answer: Fast mode (default, 2–3 model calls, for free and rate-limited models) and Agent mode (four agents in the reference runtime, about 12 calls).
- Replay a recorded run without a model key: the recorded answer is labelled as recorded, then every cited section is read again from the live publishers (with consent) and every quote re-checked.
- Agent chat UI comes from the vendored reference runtime (vendor/agentify-website, unchanged); RuleTrail styles around it but does not edit it.
- Strict CSP (no inline scripts); UI renders text with textContent only.
- Terminology: source/publisher, section, citation, verified quote (exact or normalized), declared authority, conflict, gap.
- Dropped: a "battle mode" page (keyword baseline vs RuleTrail) and a PDF.js citation viewer. The baseline comparison lives in the evaluation (eval/) instead, and citations use the browser's own PDF viewer.

## Brand Commitments

- Name: RuleTrail ("Federated vectorless search for the open agentic web").
- Demo content is synthetic and must always be labeled as a fictional jurisdiction, not real law, not legal advice.
- RuleTrail never claims which rule legally governs; it reports what each publisher declares.

## Evidence on Hand

- Demo corpus: three synthetic rulebooks in publishers/{state,county,city}.
- Browser end-to-end test (scripts/e2e/run_e2e.mjs, scripted test router, not a model): Agent mode allow / deny / Escape, Fast mode, and replay with live re-verification of a test-fixture recording. Report and screenshots go to .logs/e2e/.
- Evaluation set (eval/questions.json) and BM25 baseline results (eval/results/). eval/run_fast.mjs runs Fast mode over all 24 questions with a real model; no real-model results exist yet. Do not invent any.
- Recorded runs: none yet. frontend/web/recordings/ ships empty until a real run is saved.

## Product Principles

1. Show the mechanism: keep the retrieval map, trail and conflict radar visible alongside the answer, never hidden behind tabs.
2. Unverified stays obvious: unverified claims and unresolved conflicts always look clearly different from verified ones.
3. Proof over prose: model-written text is labeled as such; only checked quotes carry authority.
4. Consent is explicit and per origin.
5. Honest gaps: say what the sources do not answer rather than filling it in.

# RuleTrail

**Ask one question across rulebooks that independent sites publish, and get an answer where every quote is checked against the publisher's own text.**

RuleTrail reads a state, a county and a city rulebook, each hosted by its own publisher as an Open Agentic Web site. It asks before contacting each publisher and reads only the sections it needs. It checks each section's SHA-256 hash and every quote, and it shows where the rulebooks disagree and what each publisher declares about which rule takes priority.

<!-- TODO: add a screenshot of the answer page at docs/images/hero.png -->
![RuleTrail answer page](docs/images/hero.png)

**Live demo:** TODO: https://…pages.dev/

**Try it without a key:** click **Replay a recorded run** under the question box. The page replays a real run, then reads the cited sections again from the live publishers (after you allow them) and re-checks every quote. Each quote is marked "re-verified now ✓" or "changed since recording ✗".

## How it works

```
                         your browser
  ┌──────────────────────────────────────────────────────────┐
  │ RuleTrail page                                           │
  │  1. asks you which publishers it may contact             │
  │  2. reads each allowed publisher's outline (tree.json)   │
  │  3. picks sections, downloads only those                 │
  │  4. SHA-256 of each section must match the outline       │
  │  5. the model writes an answer with quotes               │
  │  6. every quote is searched for in the checked text      │
  │  7. conflicts: what each publisher declares (authority)  │
  │  8. gaps: what no source answers                         │
  └──────┬───────────────────────┬───────────────────────────┘
         │ your key, only here   │ public files, no key, no cookies,
         ▼                       ▼ only to publishers you allowed
   your AI provider     state site · county site · city site
                        (static Open Agentic Web sites)
```

- **Three publisher sites and RuleTrail.** Each publisher is a static site with an agent manifest, its own agent network, and a RuleTrail bundle (outline, sections, references, authority declarations). The publisher CLI below builds them.
- **Consent.** Nothing is contacted until you allow it, per origin.
- **Hash checks.** A section whose text does not match the hash in the publisher's outline is withheld.
- **Quote checks.** Code, not the model, decides whether a quote is in the section text. Quotes it cannot find stay on the page, marked "not verified".
- **Conflicts with declared authority.** When two publishers' provisions disagree, RuleTrail reports what each one declares (for example "overrides" or "defers to") and whether those declarations settle it. It never decides which rule legally governs.
- **Gaps.** Questions the sources do not cover are listed as such.

The page shows the work: a five-step "How we got this" strip, a retrieval map of every section read, and the full event trail.

## Fast mode and Agent mode

- **Fast mode** (default): about 2–3 model calls per question. The model picks sections from the outlines, RuleTrail reads and checks them, and the model writes one answer, with at most one repair call. Made for free and rate-limited models.
- **Agent mode**: four agents (navigator, source scout, section reader, answer writer) in the Open Agentic Web reference runtime, about 12 model calls.

Both use the same retrieval, hash checks, quote checks and authority rules. See [ARCHITECTURE.md §4a](docs/ARCHITECTURE.md#4a-fast-mode-vs-agent-mode).

## What is verified and what is model-written

- **Verified by code:** that each section's text matches the hash its publisher posted, and that each quote is in that text (exactly, or with only spacing and quote marks differing).
- **Model-written:** the summary, the wording of each claim, and which sections were picked. A verified quote shows the publisher said those words. It does not prove the claim drawn from them is right, so read the quote.
- **What a hash proves:** that the text is consistent with the outline that site posted. It does not prove who wrote it.
- **Authority:** RuleTrail reports what publishers declare about themselves. That is not a legal finding.

## Evaluation

24 hand-written questions over the synthetic corpus ([eval/questions.json](eval/questions.json)), scored by [eval/evaluate.mjs](eval/evaluate.mjs).

| System | Questions | Recall | All gold found | Precision | Conflict found | Abstained when unanswerable | Sections fetched |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BM25 keyword baseline (top 5, every section downloaded) | 24 | 0.74 | 0.67 | 0.20 | 0.33 | 0.00 | 58 |
| RuleTrail Fast mode | TODO: run eval/run_fast.mjs | | | | | | |

The baseline row comes from [eval/results/baseline_bm25_k5.json](eval/results/baseline_bm25_k5.json). For RuleTrail, recall counts only sections cited with a verified quote.

## Conformance

TODO: link docs/conformance/ reports.

## Run it locally

Needs Node.js 22+, Python 3.10+ and Chrome (for the browser test).

```bash
git clone https://github.com/AafreenShaikh28/RuleTrail.git && cd RuleTrail
python3 -m venv publisher/.venv
publisher/.venv/bin/pip install -e "publisher[dev]"
scripts/build_demo.sh                                    # builds and validates the 3 publisher sites
node frontend/build.mjs --config frontend/config/local.json --out frontend/dist
scripts/dev.sh                                           # serves the 4 sites
```

Open http://app.localhost:8080/ and add your AI provider key in **⚙ AI model settings**. The key stays in your browser and goes only to that provider.

Tests:

```bash
node --test frontend/tests/*.test.mjs
(cd publisher && .venv/bin/python -m pytest -q)
node scripts/e2e/run_e2e.mjs        # browser test; stop dev.sh first (needs ports 8080-8083 and 8099)
```

The browser test uses a scripted test router, not a model. It needs no key.

## Publisher CLI: make your own rulebook site

For anyone who publishes rules. One command turns a PDF or Markdown rulebook into a static Open Agentic Web site that RuleTrail and other agents can read:

```bash
publisher/.venv/bin/ruletrail build my-rules.pdf --config publisher.yaml --output site/
publisher/.venv/bin/ruletrail validate site/
```

`publisher.yaml` names the publisher, the document and its authority declarations. See [publishers/city/publisher.yaml](publishers/city/publisher.yaml) for an example. Host the output folder on any static host.

## Limits

- The demo corpus is synthetic: three short rulebooks for a fictional jurisdiction, 77 sections in total.
- The three publishers are fixed in RuleTrail's configuration. It does not discover new ones.
- The answer is only as complete as the sections the model picks, within a read budget.
- **Not legal advice.** Nothing here is real law.

## License

Apache-2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The vendored runtime in `vendor/agentify-website` keeps its own Apache-2.0 license. The demo rulebooks are CC0-1.0.

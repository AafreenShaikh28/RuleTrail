<div align="center">

# RuleTrail

**Ask one question across rulebooks that independent sites publish.<br>Get an answer where every quote is checked against the publisher's own text.**

[![Live demo](https://img.shields.io/badge/live%20demo-ruletrail--d7s.pages.dev-62466B?style=for-the-badge)](https://ruletrail-d7s.pages.dev/)
[![Open Agentic Web Challenge](https://img.shields.io/badge/Open%20Agentic%20Web-Challenge%20entry-45364B?style=for-the-badge)](https://cognizant-agenticweb.devpost.com/)
[![Conformance](https://img.shields.io/badge/conformance-Stage%201%20PASS-2F6B45?style=for-the-badge)](docs/conformance/)
[![License](https://img.shields.io/badge/license-Apache--2.0-8C93A8?style=for-the-badge)](LICENSE)

[Try it](#try-it-in-30-seconds) · [Example](#what-it-does) · [How it works](#how-it-works) · [What's verified](#what-is-verified-and-what-is-model-written) · [Results](#evaluation) · [Run locally](#run-it-locally) · [Publish your own rulebook](#publisher-cli-make-your-own-rulebook-site)

![RuleTrail answer page](docs/images/hero.png)

</div>

## Try it in 30 seconds

| | No key needed | With your own key |
| --- | --- | --- |
| **1** | Open **[ruletrail-d7s.pages.dev](https://ruletrail-d7s.pages.dev/)** | Open **[ruletrail-d7s.pages.dev](https://ruletrail-d7s.pages.dev/)** |
| **2** | Click **Replay a recorded run** | Add a key in **⚙ AI model settings** (free models work) |
| **3** | Allow the three publishers when asked | Pick an example question, or type your own |
| **4** | Watch every quote get **re-verified live** ✓ | Allow the publishers and watch it read, check and answer |

> Fast mode was tested with `openai/gpt-oss-120b` on Groq's free tier. Your key stays in your browser and goes only to the provider you chose.

## What it does

> **"Can I sell home-baked bread at a weekend market in Fernhill?"**

Three rulebooks, published by three different sites, each answer part of this:

| Publisher | What its rulebook says | |
| --- | --- | --- |
| 🟦 **State** | A cottage food operation may sell bread at weekend markets (§3.1, §4.3). | ✓ quote verified |
| 🟦 **State** | A county or city permit requirement for cottage food sales "does not apply to that operation" (§1.3). | ✓ quote verified |
| 🟩 **County** | Every vendor, "including a cottage food operation", must hold a Temporary Event Food Permit (§5.2). | ✓ quote verified |

**RuleTrail flags the state and county as being in conflict.** The state *declares* that it overrides the county, and the county never declares that it defers, so RuleTrail reports a one-sided claim it can't settle. A plain chatbot tends to give a confident "yes". RuleTrail shows you the disagreement, with both quotes, and links to the source documents.

<details>
<summary><b>What else is on the answer page?</b></summary>

- A large verdict with counts of verified claims, unverified claims and conflicts
- The conflicting provisions side by side, coloured by publisher
- Key points with one-click quotes and an **Open source** link to the original document
- Key points that rest on one side of an unresolved conflict, marked as **disputed**
- A list of gaps the sources don't answer
- A five-step **How we got this** strip, a retrieval map of every section read, and the full replayable trail
- Export to JSON, Markdown or print/PDF

</details>

## How it works

```mermaid
flowchart LR
    U([You]) -->|question| R

    subgraph B [Your browser]
        R[RuleTrail page]
        R --> C{Consent<br/>per publisher}
        C --> P[Pick sections<br/>from outlines]
        P --> F[Fetch only those<br/>+ follow references<br/>+ follow declarations]
        F --> H[SHA-256 check<br/>each section]
        H --> W[Model writes<br/>answer with quotes]
        W --> V[Code checks<br/>every quote]
        V --> A[Answer, conflicts,<br/>gaps, trail]
    end

    P -. your key only .-> M[(Your AI provider)]
    W -. your key only .-> M
    F -- public files,<br/>no key, no cookies --> S1[State site]
    F --> S2[County site]
    F --> S3[City site]
```

- **Independent publishers.** Each rulebook is its own static Open Agentic Web site with an agent manifest, an agent network and a RuleTrail bundle (outline, sections, references, authority declarations). Live: [state](https://ruletrail-state.pages.dev/) · [county](https://ruletrail-county.pages.dev/) · [city](https://ruletrail-city.pages.dev/).
- **Consent.** Nothing is contacted until you allow it, per origin.
- **Hash checks.** A section whose text doesn't match the hash in the publisher's outline is withheld.
- **Quote checks.** Code, not the model, decides whether a quote is in the section text. Quotes it can't find stay visible, marked "not verified".
- **Declared authority.** Publishers declare relations such as "our §1.3 overrides the county's §5.2". RuleTrail reads both sides of each declaration, asks the model to compare them, and reports what each publisher declares. It never decides which rule legally governs.
- **Gaps.** Questions the sources don't cover are listed as such.

<details>
<summary><b>Fast mode vs Agent mode</b></summary>

| | Fast mode (default) | Agent mode |
| --- | --- | --- |
| Model calls per question | about 2–3 | about 12 |
| How it works | The model picks sections, code reads, checks and follows references and declarations, the model writes one answer (at most one repair call) | Four agents (navigator, source scout, section reader, answer writer) in the Open Agentic Web reference runtime |
| Best for | Free and rate-limited models | Stronger models, showing the full agent network |
| If the model's picks are unusable | Keyword search takes over | The agent retries |

Both use the same retrieval, hash checks, quote checks and authority rules. Details in [ARCHITECTURE.md §4a](docs/ARCHITECTURE.md#4a-fast-mode-vs-agent-mode).

</details>

## What is verified and what is model-written

| | Who decides | What it proves |
| --- | --- | --- |
| Section text matches the publisher's hash | **Code** | The text is consistent with the outline that site posted, not who wrote it |
| Each quote is in the section text | **Code** | The publisher said those words, exactly or with only spacing and quote marks differing |
| Summary, claim wording, sections picked | Model | Nothing on its own; read the quote |
| Whether two declared provisions disagree | Model | Nothing on its own; both quotes are shown |
| Which rule takes priority | Publishers' own declarations | What each publisher claims, not a legal finding |

## Evaluation

24 hand-written questions over the synthetic corpus ([eval/questions.json](eval/questions.json)): single-section, multi-section, conflict, cross-reference and unanswerable, scored by [eval/evaluate.mjs](eval/evaluate.mjs).

| | Keyword baseline (BM25, top 5) | **RuleTrail Fast mode** (`openai/gpt-oss-120b`, Groq free tier) |
| --- | --- | --- |
| Right sections found (recall) | 0.74 | **0.95** |
| Every right section found | 0.67 | **0.90** |
| Precision of what it cites | 0.20 | **0.81** |
| Declared conflicts reported | 0.33 | **0.67** |
| Says "not found" when the sources don't answer | 0.00 | **1.00** (3 of 3) |
| Sections downloaded per question | 58 (all) | **4.75** |
| Model calls per question | none | 2 |

RuleTrail's recall counts only sections cited with a verified quote. All 24 questions finished with 2 model calls each; one fell back to keyword picks. It missed the conflict on one of the three questions that involve one (q13, "which permits do I need?"), and it found one of the two right sections on q12 and q19. One run on one model: results vary between runs and models. Raw results: [run](eval/runs/groq-gpt-oss-120b.json), [scores](eval/results/groq-gpt-oss-120b.json), [baseline](eval/results/baseline_bm25_k5.json).

## Conformance

All four live sites pass the challenge's official checker ([cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), `conformance/check_site.mjs`): published files, HTTPS and CORS, and the page check. The page runs its agent network, asks before the irreversible source-access action and before contacting a partner, and sends the visitor's key only to the model router. Reports: [docs/conformance/](docs/conformance/).

## Run it locally

<details>
<summary><b>Setup and start</b> (Node.js 22+, Python 3.10+)</summary>

```bash
git clone https://github.com/AafreenShaikh28/RuleTrail.git && cd RuleTrail
python3 -m venv publisher/.venv
publisher/.venv/bin/pip install -e "publisher[dev]"
scripts/build_demo.sh                                    # builds and validates the 3 publisher sites
node frontend/build.mjs --config frontend/config/local.json --out frontend/dist
scripts/dev.sh                                           # serves the 4 sites
```

Open http://app.localhost:8080/ and add your AI provider key in **⚙ AI model settings**. The county site is served on `[::1]` (IPv6 loopback) so the four sites get separate origins. After changing code, run the two build commands again: `dev.sh` serves what is already built.

</details>

<details>
<summary><b>Tests</b></summary>

```bash
node --test frontend/tests/*.test.mjs
(cd publisher && .venv/bin/python -m pytest -q)
node scripts/e2e/run_e2e.mjs        # browser test; stop dev.sh first (needs ports 8080-8083 and 8099, and Chrome)
```

The browser test uses a scripted test router, not a model, so it needs no key.

</details>

<details>
<summary><b>Run the evaluation</b></summary>

Reproduce the [evaluation](#evaluation) with your own model:

```bash
export RT_EVAL_BASE_URL=<router URL>  RT_EVAL_MODEL=<model id>  RT_EVAL_API_KEY=<your key>
node eval/run_fast.mjs --name my-run
node eval/evaluate.mjs --run eval/runs/my-run.json --out eval/results/my-run.json
```

</details>

<details>
<summary><b>Deploy</b></summary>

Each site is a static folder. The live demo runs on Cloudflare Pages, one project per site; any static host that honours the generated `_headers` file works.

```bash
scripts/build_demo.sh
node frontend/build.mjs --config frontend/config/production.json --out frontend/dist
npx wrangler pages deploy publishers/state/dist  --project-name ruletrail-state
npx wrangler pages deploy publishers/county/dist --project-name ruletrail-county
npx wrangler pages deploy publishers/city/dist   --project-name ruletrail-city
npx wrangler pages deploy frontend/dist          --project-name ruletrail
```

`frontend/config/production.json` lists the frontend origin and the three publisher URLs.

</details>

## Publisher CLI: make your own rulebook site

**For anyone who publishes rules.** One command turns a PDF or Markdown rulebook into a static Open Agentic Web site that RuleTrail and other agents can read and verify:

```bash
publisher/.venv/bin/ruletrail build my-rules.pdf --config publisher.yaml --output site/
publisher/.venv/bin/ruletrail validate site/
```

`publisher.yaml` names the publisher, the document and its authority declarations ([example](publishers/city/publisher.yaml)). Host the output folder on any static host.

## Limits

- The demo corpus is synthetic: three short rulebooks for a fictional jurisdiction, 77 sections in total.
- The three publishers are fixed in RuleTrail's configuration. It doesn't discover new ones.
- Answers are only as complete as the sections read, within a read budget. Declared conflicts are found reliably; undeclared disagreements depend on the model noticing them.
- Free models are rate-limited and vary from run to run.
- **Not legal advice.** Nothing here is real law.

## License

Apache-2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The vendored runtime in `vendor/agentify-website` keeps its own Apache-2.0 license. The demo rulebooks are CC0-1.0.
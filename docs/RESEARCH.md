# RuleTrail research report

Status: Phase 0. Written 2026-12-17. Every paper below was checked against its arXiv
abstract page (title and first author) on that date. Repository facts come from cloning
the repository and reading its code; commit hashes are given.

## 1. Primary sources (normative for RuleTrail)

### 1.1 Open Agentic Web MVP spec and conformance check

- Repo: https://github.com/cognizant-ai-labs/agentic-web (commit `295c757`, 2026-12-16, Apache-2.0)
- Spec: `docs/worldwide_agentic_web_mvp_spec.md`, **MVP Profile 0.3, 18 Nov 2026**
- Conformance tool: `conformance/check_site.mjs` (Node 22 + Chrome, no npm packages)

What it requires that shapes RuleTrail:

| Finding | Consequence for RuleTrail |
| --- | --- |
| A site publishes `agent-manifest.json` (networks with `name`, `front_man`, `hocon`), a resolved network JSON, optional `links.json`; all CORS-readable (§3.3). | Every publisher bundle and the frontend publish these. The CLI generates them. |
| A peer network URL is `<site base>/<network name>`; the runtime must pick the exact manifest entry or fail (§3.2). | Publisher network names are stable ASCII identifiers (`cascadia_cottage_food`). |
| The page check drives the real page in headless Chrome with a scripted model, and checks the visitor key only reaches the router (P1–P6). | The frontend must keep a chat input the check can find (`data-agent-check` marks) even though the UI is not chat-first. |
| Site actions are named `website_<name>` and listed in `actions.agentTools`; only `effect: "irreversible"` actions make the runtime ask the visitor. | All RuleTrail retrieval tools are site actions. The source-access request is the one action the runtime must confirm. |
| Peer networks run in the caller's browser on the caller's router; they get only actions their own **bridge** shares (`bridge/bridge-actions.js`, `availability: "bridge"`, `callerOrigins`). Bridge reads run in a hidden frame on the publisher's origin. | This is the spec-native way for a publisher to expose its rulebook. Rulebooks are public, so bridge reads use `callerOrigins: ["*"]`. |
| Per visitor message the reference runtime allows 4 partner calls (1 per partner), 24 agent calls and 90 s; nesting ≤ 5. These are hard-coded in `runtime/engine.js` (`runTurn`), not configurable per network. | Retrieval tools are batch-shaped (read several sections per call) so a 4-agent run fits in 24 agent calls / 90 s. |
| Runtime consent (`engine.requestConsent`) covers partner networks and MCP only. A fetch made inside a site action is invisible to it. | **RuleTrail needs its own consent layer** for direct publisher-file retrieval (confirmed by reading `engine.js` §`requestConsent`/`runner.js`; browser confirmation is experiment E2). |
| Time a visitor spends in a runtime dialog (`askVisitor`) pauses the 90 s clock. | The source-access request goes through the runtime's confirmation path so consent time is not charged to the agents. |

E1 (`experiments/e1_minimal_publisher`) is the smallest site built this way; it **passes**
the conformance check locally (`--local-site --scripted-only`). See
`docs/IMPLEMENTATION_TRACKER.md`.

### 1.2 Reference runtime (agentify-website skill)

- `skills/agentify-website/runtime/`: a patched copy of nsdeploy's browser runtime
  (nsdeploy commit `53a787c`). Apache-2.0. The skill says to copy it unchanged; RuleTrail
  vendors it at `vendor/agentify-website/` and never edits it (see `PROVENANCE.md`).
- `scripts/build_network.mjs` converts HOCON to `<network>.network.json` with the
  runtime's own parser and validator, and writes the bridge files. RuleTrail's CLI calls it
  when Node is available, so publisher networks are validated by the same code browsers run.

### 1.3 PageIndex (VectifyAI)

- Repo: https://github.com/VectifyAI/PageIndex (commit `d6edcdd`, 2026-12-15), **MIT**.
- Approach: build a table-of-contents style tree (`node_id`, `title`, `start_index`,
  `end_index`, optional `summary`, children `nodes`) and let an LLM reason over the tree to
  pick nodes, instead of chunk embeddings.
- Markdown (`page_index_md.md_to_tree`) builds the tree from headings and needs no model
  unless summaries are requested. The PDF path (`page_index_classic`) uses an LLM to find
  and verify the table of contents and section starts.
- Dependencies: litellm, openai, openai-agents, mcp, PyPDF2, pypdfium2, Pillow and more.

**Decision.** RuleTrail's CLI has its own small, deterministic tree builder (Markdown
headings; PDF numbered-heading detection with page tracking) so a publisher can build a
bundle with no model key and get byte-identical output each run. PageIndex is supported
as an **optional adapter** (`--tree-builder pageindex`) that converts PageIndex JSON into
RuleTrail's tree format; it lives in its own module and uses only PageIndex's documented
output fields. We adopt PageIndex's core idea (reason over a ToC tree, read only selected
nodes) and its node fields (title, page range, summary).

### 1.4 PDF.js, D3/SVG, Web Crypto

- Mozilla PDF.js (https://github.com/mozilla/pdf.js, Apache-2.0): `pdfjs-dist` renders a
  page to canvas plus a text layer; the text layer's spans can be searched to highlight a
  quote. Page navigation is reliable; highlight depends on the PDF's text extraction
  order, so RuleTrail falls back to page-only navigation and says so.
  (Later dropped: RuleTrail does not ship PDF.js. "Open source" opens the publisher's PDF
  at the cited page in the browser's own viewer.)
- Visualization: plain SVG with a tidy-tree layout written in a few dozen lines (no D3
  dependency unless needed). Decision deferred to Phase 6.
- Web Crypto `crypto.subtle.digest("SHA-256", bytes)` is available in browsers and in
  Node ≥ 18 (`globalThis.crypto`), so the browser verifier and its Node tests run the same
  code.

## 2. Papers

| Paper | Problem / approach | What RuleTrail takes | What it does not take |
| --- | --- | --- | --- |
| Sarthi et al., **RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval**, ICLR 2024, arXiv:2401.18059 | Long documents lose global context in flat chunk retrieval; builds a tree of recursive cluster summaries and retrieves across levels. | Evidence that tree-structured retrieval helps multi-level questions; node summaries as navigation aids. | Embedding clustering and model-written summary trees. RuleTrail uses the publisher's own heading structure, which is authoritative and stable. |
| Chen et al., **Walking Down the Memory Maze: Beyond Context Limit through Interactive Reading** (MemWalker), arXiv:2310.05029 | Builds a summary tree and lets the LLM navigate it, backtracking from dead ends. | The closest design to RuleTrail's scout: navigate top-down, inspect summaries, backtrack. Dead ends are recorded and shown in the tree map. | Model-generated summary nodes as the only index. |
| Yao et al., **ReAct**, arXiv:2210.03629 | Interleaving reasoning and tool actions. | Tool-using agents with observable action traces; the retrieval log is the action trace. | Free-form thought text as an explanation (RuleTrail shows recorded events, not narrated reasoning). |
| Liu et al., **Lost in the Middle**, arXiv:2307.03172 | Models use information in the middle of long contexts poorly. | Motivation for reading a few selected sections instead of whole documents. | — |
| Wang et al., **FeB4RAG: Evaluating Federated Search in the Context of RAG**, arXiv:2402.11891 | Resource selection and result merging across many search engines for RAG. | Framing: source (resource) selection is a distinct step before retrieval; RuleTrail's navigator does it explicitly and asks consent per source. | Central broker that queries engines server-side. |
| Gao et al., **Enabling LLMs to Generate Text with Citations** (ALCE), arXiv:2305.14627 | Benchmark and metrics for citation recall/precision. | Evaluation vocabulary: claim-level citation support. | NLI-model-based support judgement; RuleTrail checks exact quotes deterministically. |
| Liu, Zhang, Liang, **Evaluating Verifiability in Generative Search Engines**, arXiv:2304.09848 | Found many generated sentences unsupported by their citations. | Motivation for verifying every quote mechanically and excluding unverified claims. | — |
| Bohnet et al., **Attributed Question Answering**, arXiv:2212.08037 | Defines and evaluates attribution of answers to sources. | Every claim carries (source, section id, quote). | — |
| Gao et al., **RARR**, arXiv:2210.08726 | Post-hoc research-and-revise to attribute text. | Separating "write" from "verify". | Letting a model revise its own claims as the verification step. |
| Asai et al., **Self-RAG**, arXiv:2310.11511 | Model critiques its own retrieval and generation via reflection tokens. | Retrieval on demand. | Self-critique as verification: RuleTrail never trusts a model to verify its own quotes. |
| Greshake et al., **Not what you've signed up for: Indirect Prompt Injection**, arXiv:2302.12173 | Retrieved content can hijack LLM-integrated apps. | Threat model: every section, summary and peer answer is untrusted. | — |
| Hines et al., **Spotlighting**, arXiv:2403.14720 | Mark untrusted input (delimiters, datamarking, encoding) so models can tell data from instructions. | Untrusted-data envelopes on all retrieved text. Known to reduce, not eliminate, injection. | Relying on it alone. |
| Debenedetti et al., **Defeating Prompt Injections by Design** (CaMeL), arXiv:2503.18813 | Separate control flow from untrusted data; capabilities limit what data can do. | Design principle: retrieved text can only become *quoted data*; tools are read-only and allowlisted, outputs are validated by code. | The full interpreter/capability system (too heavy for this project). |
| Debenedetti et al., **AgentDojo**, arXiv:2406.13352 | Benchmark for injection attacks on tool-using agents. | Pattern for RuleTrail's malicious-document tests (injection inside a section). | — |
| Zhang et al., **Agentic Information Retrieval**, arXiv:2410.09713 | IR as an agent acting over states and tools. | Framing for the scout/reader split. | — |
| Singh et al., **Agentic RAG survey**, arXiv:2501.09136 | Taxonomy of agentic RAG (single/multi-agent, hierarchical). | Justifies a small hierarchical multi-agent design. | Adding agents beyond the four with distinct jobs. |
| Wu et al., **AutoGen**, arXiv:2308.08155 | Multi-agent conversation framework. | — (RuleTrail uses the Neuro SAN data model required by the spec instead.) | A conversation framework; the spec mandates the network format. |

Classic baseline: Robertson & Zaragoza, *The Probabilistic Relevance Framework: BM25 and
Beyond*, Foundations and Trends in IR 3(4), 2009. RuleTrail's evaluation baseline is
BM25 over all sections of all sources (`eval/evaluate.mjs --baseline`), and Fast mode
falls back to BM25 over section titles and summaries when the model's picks are unusable.

## 3. Gaps RuleTrail addresses

1. PageIndex-style retrieval assumes one party holds the document and the index. RuleTrail
   keeps each index **on the publisher's origin** and retrieves across origins in the
   visitor's browser, with per-origin consent.
2. Citation work evaluates attribution after the fact with models. RuleTrail **checks
   quotes deterministically** (exact match after a documented normalization) and section
   integrity against publisher-published SHA-256 hashes, and refuses to show unverified
   quotes as verified.
3. Agentic web demos usually expose site actions for commerce. RuleTrail shows the same
   protocol publishing **documents**, with a CLI so any publisher can produce a conforming
   bundle.
4. Authority between documents is usually assumed. RuleTrail only applies **publisher-
   declared** precedence and shows unresolved conflicts as unresolved.

## 4. Licensing summary

| Component | License | Use |
| --- | --- | --- |
| agentify-website runtime, scripts, templates | Apache-2.0 | Vendored unchanged; copied into bundles. NOTICE/LICENSE kept. |
| PageIndex | MIT | Optional adapter only; not vendored. |
| PDF.js (`pdfjs-dist`) | Apache-2.0 | Considered for a PDF viewer; dropped, not used. |
| pypdf | BSD-3-Clause | PDF text extraction in the CLI. |
| Demo rulebooks | Original synthetic text, CC0 | Fictional jurisdictions, labeled as not real law. |

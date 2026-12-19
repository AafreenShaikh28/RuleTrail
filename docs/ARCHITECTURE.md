# RuleTrail architecture

Status: describes the code on `main`. Everything below is built and covered by the tests
named in [IMPLEMENTATION_TRACKER.md](IMPLEMENTATION_TRACKER.md).

## 1. The pieces

```
                 visitor's browser (one tab, on the RuleTrail frontend origin)
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │  RuleTrail page                                                              │
 │   ├─ reference runtime (vendored, unchanged) runs network "ruletrail"        │
 │   │     navigator ─┬─ source_scout ── website_fetch_index / list_children    │
 │   │                ├─ section_reader ─ website_read_sections / follow_ref    │
 │   │                ├─ answer_writer ── website_submit_answer (re-checks      │
 │   │                │                   quotes and authority in code)        │
 │   │                └─ partner tools: https://<publisher>/<network>  (§3.2)    │
 │   ├─ RuleTrail site actions (src/actions)  → guarded fetch (src/networking)   │
 │   ├─ consent store (src/consent)  · event log (src/events)                    │
 │   └─ UI: answer card, conflict callout, retrieval map, trail, recordings     │
 └───────────────┬────────────────────────────────┬─────────────────────────────┘
                 │ model calls (visitor key)      │ public GETs, no credentials,
                 ▼                                ▼ only to approved origins
        visitor's LLM router            publisher A / B / C (static hosting, CORS *)
        (Otari, OpenAI-compatible)      agent-manifest.json, <net>.network.json,
                                        links.json, bridge/, runtime/,
                                        ruletrail/{tree,refs,authority}.json,
                                        ruletrail/sections/<id>.json, source.pdf
```

Four origins in the demo: the frontend and three publishers (state, county, city of a
**fictional** jurisdiction). Every one of them is a conforming agent site.

### 1a. The page (answer first)

Top to bottom: a dark masthead with the per-publisher consent chips; one question bar
that drives both modes (in Agent mode it hands the question to the runtime's chat
input); the answer card (verdict and count tiles, the conflict callout, key points with
quotes behind "Show quote", unverified claims always open, gaps, the synthetic-corpus
notice and exports); then "How we got this" (`src/ui/howStrip.js`, five steps derived
from the event log) and a compact retrieval map, which sit in a sticky right column from
1200px. The full trail and the runtime's own header, agent list and chat are in collapsed
drawers. Before the first question only the question bar and three publisher cards show.

"Open source" on a citation opens the publisher's own file in a new tab: a PDF at the
cited page (`source.pdf#page=N`, shown by the browser's own PDF viewer), or a Markdown
rulebook's rendered page at the section's anchor. RuleTrail has no viewer of its own.

Every colour is a custom property at the top of `frontend/web/app.css`. Grape is the one
accent; status colours appear only on status elements, each with an icon and a word;
publisher colours (from the frontend config) appear only as stripes, dots and map
swatches. The runtime's widgets are restyled only through its `--ns-*` variables and
selectors scoped to RuleTrail's containers; `vendor/` is unchanged.

## 2. Two federation paths (both required)

**A. Spec peer loading (§3.2).** The navigator lists each publisher's network URL as a
partner tool. When called, the runtime shows its consent card, fetches the publisher's
manifest and network, loads the publisher's `bridge/action-bridge.html` in a hidden frame
and runs the publisher's own `rulebook_librarian` in the visitor's tab on the visitor's
router. The librarian's reads (`get_outline`, `read_sections`) run **on the publisher's
origin** through the bridge. Limits: 4 partner calls per message, 1 per partner.

**B. RuleTrail deep retrieval.** The frontend's own site actions fetch the publisher's
public RuleTrail files directly (CORS GET, `credentials: "omit"`), after RuleTrail
consent. This is what the tree map, hash verification and quote verification run on.
Path A cannot carry these because a peer answer comes back as text.

## 3. Consent (two layers)

1. Runtime consent card — partner networks (path A). Owned by the runtime.
2. RuleTrail source access — path B. The navigator calls `website_request_source_access`
   with origins and a reason. It is the one action marked `effect: "irreversible"`
   (contacting an outside origin discloses the visitor's IP and interest and cannot be
   undone), so the runtime must ask the visitor before it runs and the model cannot skip
   it; dialog time pauses the 90 s budget. `site.js` answers the runtime's confirmation
   hook with RuleTrail's own per-origin dialog (`src/ui/consentDialog.js`). Fast mode and
   replay open the same dialog directly. The decision is stored per origin for the tab
   session. `src/networking/guardedFetch.js` refuses any URL whose origin is not approved,
   uses `redirect: "error"` so a redirect cannot silently reach a new origin, and
   validates content type and size. Denied origins are never contacted.

## 4. Agents (network `ruletrail`)

| Agent | Job | Tools |
| --- | --- | --- |
| `navigator` (front) | Understands the question, decides if clarification is needed, picks sources from the directory in its instructions, starts the question and asks for access in one call (allowed indexes load right away), sets the read budget, delegates, returns the final answer | `website_request_source_access`, `source_scout`, `section_reader`, `answer_writer`, 3 partner network URLs |
| `source_scout` | Gets the two-level outline of every approved source in one call, opens deeper branches only when needed, returns a plan of section ids with reasons | `website_fetch_index`, `website_list_children` |
| `section_reader` | Reads selected sections (hash-verified), follows cross-references, returns exact quotes with provenance | `website_read_sections`, `website_follow_ref`, `website_list_children` |
| `answer_writer` | Builds claims only from read sections, reports conflicts and gaps, and submits; may revise once if quotes failed | `website_submit_answer` |

`website_submit_answer` takes a structured answer (claims with source, section id and
quote). The page re-verifies every quote in code before rendering; the model's own
statement that something is verified is never displayed as verification. It also
resolves declared authority for each conflict, and returns the failed quotes so the
writer can submit one corrected version.

Model calls per question: one full question takes about 12 sequential model calls
(navigator 5, scout 2, reader 3, writer 2). The vendored runtime gives each visitor
message 90 seconds, so steps that never needed judgment (listing the fixed source
directory, loading indexes after consent, checking quotes and authority) run in code,
and tool results carry outlines rather than page ranges and hashes. This keeps slow or
rate-limited free models inside the limit more often.

## 4a. Fast mode vs Agent mode

The page offers two ways to answer. Both use the same retrieval session, per-origin
consent, section budget, SHA-256 checks, quote verification and events.

**Fast mode (default)** is a fixed pipeline in `frontend/src/fast/`, outside the agent
runtime:

```
 question
    │
 1. start + consent dialog          code    nothing is fetched before this
    │
 2. load allowed indexes            code    in parallel
    │
 3. pick ≤12 sections               MODEL   outlines only; if it fails or names nothing
    │                                       real, BM25 over titles and summaries (top 8)
 4. read, follow references once    code    hash-checked, budget 16; a reference into a
    │                                       source not allowed becomes a gap
    read the other side of           code    declarations that name sections on both sides;
    declared relations                       same budget, allowed sources only, one level
    │
 5. find conflict candidates        code    pairs of read sections that a publisher's
    │                                       authority declaration names together (≤6)
 6. write the answer                MODEL   JSON in the submit_answer shape; the pairs are
    │                                       listed as "Pairs to check for disagreement"
    │
    verify in code ── failed quote or malformed JSON ──► one repair call (MODEL)
    │
 answer card
```

Step 3 understands near-miss ids such as `§1.3`, `1.3` or `state:s1.3`
(`src/fast/picks.js`), but only ids that exist in an allowed source count. What it could not
read is logged as `rejected` on the `sections_picked` event.

After step 4, when a relation in force names sections on both sides and a section on one
side was read, Fast mode reads the named sections on the other side (`overrides` relations
first). Their references and declarations are not followed. A source not allowed, or a
used-up budget, becomes a gap, and each read is logged as `authority_followed`.

Step 5 makes declared conflicts harder to miss. The six places are shared round-robin across
relations, `overrides` first, so one relation that names many sections cannot crowd out the
others. A relation's `note` goes to the model with its pair. It uses the same `applies` test as
`resolveAuthority` (`src/fast/conflictCandidates.js`) and logs a `conflict_candidates`
event. The prompt names only the two sections and the topic, not which publisher claims
authority. The model reports a conflict only if the provisions disagree, with an exact
quote from each. Code never adds a conflict itself; a reported one is verified and
resolved like any other.

**Agent mode** is the four-agent network of §4, unchanged.

Why Fast mode exists: the vendored runtime gives each message 90 seconds, and Agent mode
needs about 12 sequential model calls, which free and rate-limited models often cannot
finish. Fast mode makes 2 calls (3 with a repair). It streams each reply, with its own
limits per call (90 s to the first piece, 30 s between pieces, 180 s in all), asks for
`reasoning_effort: "low"` and a JSON reply (dropping either field if a router refuses
it), and waits out HTTP 429/503 (honouring `Retry-After`, up to 4 attempts). If the
model cannot write the answer, the card shows the verified sections it read instead,
labelled as written by RuleTrail, not a model. The partner librarians (path A) are only
available in Agent mode.

Fast mode reads the key, router and model with the runtime's own `byok.js`, so there is one
settings panel. The key is sent only to the router, never to a publisher, and is removed
from error messages. Publisher text goes into prompts as a delimited JSON data block.

## 4b. Replay and re-verify

Visitors without a model key can replay a recorded run (`src/replay/`). A recording is the
answer's JSON export (`ruletrail-answer/1`: answer and events) plus a `recording` block
(`model`, `router_host`, `recorded_at`, `mode`), saved with "Save as recording". That
button appears only for answers from a real model, never the scripted test router.
Recordings live in `frontend/web/recordings/`, listed in `index.json`; the repository
ships none.

Replay starts a question, sends the recorded events through the event log (so the trail,
map and "How we got this" draw them as usual), and shows the recorded answer under a fixed
label: "Recorded run · model · date · not generated now". Then it re-verifies: the
consent dialog asks for the cited publishers, the retrieval session reads each cited
section again (hash-checked), and `buildVerifiedAnswer` (the live checker) re-checks
every quote and the declared authority. Each citation is marked "re-verified now",
"changed since recording", "re-checked now: still not found" or, when its publisher
was not allowed, "not re-verified". No model is called.

## 5. Publisher bundle (generated by the CLI)

```
<bundle>/
  index.html                    human-readable rulebook + its own assistant
  agent-manifest.json  links.json  <network>.network.json  <network>.hocon
  site.js  site-actions.js  bridge/{action-bridge.html,agent-manifest.json,bridge-actions.js}
  runtime/                      vendored, unchanged
  ruletrail/
    publisher.json              id, name, jurisdiction, terms, version, effective date
    tree.json                   nodes: id, title, summary, pages, children, hash
    sections/<id>.json          {id, title, path, pages, text, hash}
    refs.json                   cross-references with resolution status
    authority.json              declared overrides/deferrals
  source.pdf | source.md        the original document
  _headers                      CORS for static hosts (Netlify / Cloudflare Pages)
```

Publisher network `<id>_rulebook`: `rulebook_librarian` (front) + `section_reader`,
reads shared via the bridge with `callerOrigins: ["*"]` (the rulebook is public).

## 6. Integrity and verification

- **Canonical section text** (CLI and browser identical, `shared/fixtures/hash_vectors.json`
  tests both): Unicode NFC → CRLF/CR to LF → strip trailing spaces on each line → strip
  leading/trailing blank lines → UTF-8 bytes. `hash = sha256(canonical).hex`. The hash
  covers the text only, never JSON serialization.
- **Section integrity:** expected hash comes from `tree.json`; the reader hashes the
  fetched text; a mismatch records a `hash_failed` event and the text is withheld from
  every agent and from the answer. This shows consistency with what the publisher published, not that the
  publisher is authentic.
- **Quote verification:** deterministic; normalizes whitespace runs and quote-mark
  variants (“ ” ‘ ’ « » → " ') on both sides, exact substring match, maps offsets back to
  the original text. Results: `exact`, `normalized` (only whitespace/quote marks differ),
  `not_found`, `invalid` (empty or under 12 characters), and `section_not_read` for a
  section not read in this session. No fuzzy matching.
- **Authority:** only explicit `authority.json` relations (`overrides`, `defers_to`,
  with scope and effective dates). No implicit "state beats city". Otherwise `unresolved`.

## 7. Inference

Default router in every manifest: Otari (`https://api.otari.ai/api/v1`), BYOK; the
runtime's settings panel also offers OpenRouter and other OpenAI-compatible providers.
The key stays in the visitor's browser and goes only to the router (runtime behavior;
RuleTrail's own fetch guard additionally never attaches credentials or headers).

## 8. Local development origins

| Site | URL |
| --- | --- |
| Frontend | `http://app.localhost:8080/` (same server answers as `http://127.0.0.1:8080/`) |
| State publisher | `http://localhost:8081/` |
| County publisher | `http://[::1]:8082/` |
| City publisher | `http://127.0.0.1:8083/` |

Different host names and ports are different origins, so CORS and consent behave as in
production. `scripts/serve_static.mjs` serves each site and applies the bundle's own
`_headers` file (the Cloudflare Pages format).

Open the frontend as `app.localhost` (browsers resolve `*.localhost` to loopback). The
reference runtime mirrors a visitor's key profile into a host-only cookie when the page
host is `localhost`, `127.0.0.1` or `[::1]`. Cookies ignore ports, so a frontend opened as
`127.0.0.1:8080` would let that cookie reach the city publisher on `127.0.0.1:8083` when
the runtime frames its action bridge. The publishers keep the three plain loopback names
because the vendored network builder and the conformance checker's `--local-site` mode
accept plain http only for those names. The conformance checker opens the frontend as
`127.0.0.1:8080` with its own test key. On real https hosts the runtime never sets the cookie.

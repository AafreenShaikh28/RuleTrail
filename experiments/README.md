# Phase 1 experiments

Small, throwaway-by-design sites that test one risky assumption each. Results are copied
into `docs/IMPLEMENTATION_TRACKER.md`. Content here is **synthetic**.

## E1 — smallest conforming publisher

Two agents (`rulebook_librarian`, `section_reader`), two read site actions over static
`tree.json`/`sections.json`, the same reads shared through the bridge with every caller.

```shell
cd experiments/e1_minimal_publisher/site
node ../../../vendor/agentify-website/scripts/build_network.mjs e1_rulebook.hocon --manifest agent-manifest.json
cd ../../..
node vendor/agentify-website/scripts/serve_site.mjs experiments/e1_minimal_publisher/site --port 8090
# in a clone of https://github.com/cognizant-ai-labs/agentic-web :
node conformance/check_site.mjs http://127.0.0.1:8090/ --local-site --scripted-only
```

Result on 2026-12-17: `Result: PASS` (P2 skipped: no key; scripted model only).

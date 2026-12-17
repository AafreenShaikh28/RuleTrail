# Vendored: agentify-website skill (Open Agentic Web reference runtime)

- Source: https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website
- Commit: 295c757a81b70408c2fc8dce4f69ebde1fa45461 (2026-12-16)
- License: Apache-2.0 (see LICENSE and runtime/LICENSE.txt)
- Contents: `runtime/` (browser runtime, a patched nsdeploy copy), `scripts/`
  (build_network.mjs, serve_site.mjs, check_partner.mjs), `templates/`.

RuleTrail does NOT modify these files. The publisher CLI copies `runtime/` into every
generated bundle unchanged, as the skill requires. To update: re-copy from a newer
commit, update this file, and re-run the conformance suite.

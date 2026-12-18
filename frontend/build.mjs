// Build the RuleTrail frontend into dist/ for one deployment profile.
//
//   node frontend/build.mjs --config frontend/config/local.json --out frontend/dist
//
// Steps: copy web/ and src/ → write sources.json, ruletrail.hocon, agent-manifest.json,
// links.json, _headers → copy the vendored runtime unchanged → run the reference
// build_network.mjs (validates the network with the runtime's own code).
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildNetwork, partnerToolName } from "./network/ruletrailNetwork.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDOR = path.join(HERE, "..", "vendor", "agentify-website");
const NETWORK = "ruletrail";
const OTARI = "https://api.otari.ai/api/v1";
// Quote checks and authority are not tools: submit_answer runs both in code.
const AGENT_TOOLS = ["request_source_access", "fetch_index", "list_children", "read_sections", "follow_ref", "submit_answer"];

function argument(name, fallback) {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
}

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function prepareOut(out) {
  if (await exists(out)) {
    const entries = await readdir(out);
    if (entries.length && !entries.includes("agent-manifest.json")) throw new Error(`${out} is not empty and is not a RuleTrail build; refusing to delete it.`);
    await rm(out, { recursive: true, force: true });
  }
  await mkdir(out, { recursive: true });
}

function contentSecurityPolicy(config) {
  const publishers = [...new Set(config.sources.map((s) => new URL(s.base_url).origin))];
  const local = publishers.some((o) => o.startsWith("http:"));
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // the runtime and the map set style attributes
    "img-src 'self' data:",
    // Publishers (direct retrieval) and the visitor's chosen LLM router (any https host, for BYOK).
    // Local builds only: CSP source expressions cannot name an IPv6 literal such as [::1],
    // so they allow the http: scheme. guardedFetch still refuses http except on loopback.
    `connect-src 'self' https: ${publishers.join(" ")}${local ? " http:" : ""}`,
    `frame-src 'self' ${publishers.join(" ")}${local ? " http:" : ""}`, // partner networks' action bridges
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
}

function manifest(config, networkData) {
  return {
    brand: "RuleTrail",
    networks: [{
      name: NETWORK, front_man: "navigator", hocon: `./${NETWORK}.network.json`,
      description: networkData.metadata.description, tags: ["ruletrail", "federated-search", "rulebooks"],
      sample_queries: networkData.metadata.sample_queries,
    }],
    llm_router: { base_url: OTARI, mock: false, byok_router: OTARI },
    allowed_peers: [...new Set(config.sources.map((s) => new URL(s.base_url).origin))],
    peer_policy: { mode: "closed", deny_origins: [],
      note: "RuleTrail calls the publisher networks in allowed_peers only after the visitor agrees on the runtime's card. Direct retrieval of publisher files has its own per-origin consent dialog." },
    agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network: NETWORK, front_man: "navigator", available: false,
      reason: "This is a static bundle; a public MCP facade requires an application host." },
    theme: { primary: "#45364B" },
    linking: { protocol: "nsdeploy-link/v1",
      exports: [{ network: NETWORK, front_man: "navigator", aliases: [NETWORK, "navigator"], url: NETWORK }],
      imports: [], link_updates: { mode: "browser-local" } },
    deployment: { mode: "static", self_contained_runtime: true, browser_mock: false, direct_byok: true,
      direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: AGENT_TOOLS },
  };
}

async function main() {
  const configPath = path.resolve(argument("--config", path.join(HERE, "config", "local.json")));
  const out = path.resolve(argument("--out", path.join(HERE, "dist")));
  const config = JSON.parse(await readFile(configPath, "utf-8"));
  for (const s of config.sources) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(s.id) || !/^[a-z][a-z0-9_]{2,63}$/.test(s.network)) throw new Error(`Bad source entry ${s.id}`);
    s.network_url = new URL(s.network, s.base_url).href;
  }
  await prepareOut(out);
  await cp(path.join(HERE, "web"), out, { recursive: true });
  await cp(path.join(HERE, "src"), path.join(out, "src"), { recursive: true });
  await cp(path.join(VENDOR, "runtime"), path.join(out, "runtime"), { recursive: true });
  await cp(path.join(VENDOR, "templates", "assistant.css"), path.join(out, "assistant.css"));

  const partners = config.sources.map((s) => ({ network_url: s.network_url, label: s.label }));
  const networkData = buildNetwork({ partners, sources: config.sources });
  await writeFile(path.join(out, "sources.json"), JSON.stringify({ format: "ruletrail-sources/1", sources: config.sources }, null, 2) + "\n");
  await writeFile(path.join(out, `${NETWORK}.hocon`), `# Generated by frontend/build.mjs from frontend/network/ruletrailNetwork.mjs. Do not edit.\n${JSON.stringify(networkData, null, 2)}\n`);
  await writeFile(path.join(out, "agent-manifest.json"), JSON.stringify(manifest(config, networkData), null, 2) + "\n");
  await writeFile(path.join(out, "links.json"), JSON.stringify({ version: 1, networks: { [NETWORK]: {} } }, null, 2) + "\n");
  const csp = contentSecurityPolicy(config);
  const html = (await readFile(path.join(out, "index.html"), "utf-8"))
    .replace("<meta charset=\"utf-8\">", `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  await writeFile(path.join(out, "index.html"), html);
  await writeFile(path.join(out, "_headers"),
    "/*\n  Access-Control-Allow-Origin: *\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n" +
    "/index.html\n  X-Frame-Options: DENY\n");

  const log = execFileSync(process.execPath, [path.join(VENDOR, "scripts", "build_network.mjs"), `${NETWORK}.hocon`, "--manifest", "agent-manifest.json"],
    { cwd: out, encoding: "utf-8" });
  console.log(log);
  console.log(`Partner tools: ${partners.map((p) => partnerToolName(p.network_url)).join(", ")}`);
  console.log(`Built ${out}`);
}

main().catch((error) => {
  console.error(`frontend build failed: ${error.stdout || ""}${error.stderr || ""}${error.message}`);
  process.exit(1);
});

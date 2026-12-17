// Local static server that behaves like Cloudflare Pages for RuleTrail bundles:
// it applies the bundle's own `_headers` file, so local tests exercise the same CORS
// and security headers production serves.
//
//   node scripts/serve_static.mjs <folder> --port 8081 [--host 127.0.0.1|::1] [--log file.jsonl]
//
// The log has one JSON line per request: method, path, status, Origin, whether an
// Authorization header was sent, and cookie NAMES (never values or header contents).
// Security tests read it to prove the visitor's key never reaches a publisher.
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".pdf": "application/pdf", ".md": "text/markdown; charset=utf-8", ".hocon": "text/plain; charset=utf-8",
  ".woff2": "font/woff2", ".png": "image/png", ".txt": "text/plain; charset=utf-8",
};

function argument(name, fallback) {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
}

// Parse Cloudflare Pages `_headers`: an unindented path pattern, then indented "Name: value" lines.
export function parseHeadersFile(text) {
  const rules = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      rules.push({ pattern: line.trim(), headers: {} });
    } else if (rules.length) {
      const at = line.indexOf(":");
      if (at > 0) rules[rules.length - 1].headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return rules;
}

export function headersFor(rules, urlPath) {
  const out = {};
  for (const rule of rules) {
    const regex = new RegExp(`^${rule.pattern.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    if (regex.test(urlPath)) Object.assign(out, rule.headers);
  }
  return out;
}

async function main() {
  const root = path.resolve(process.argv[2] || ".");
  const port = Number(argument("--port", "8080"));
  const host = argument("--host", "127.0.0.1");
  const logFile = argument("--log", null);
  let rules = [];
  try {
    rules = parseHeadersFile(await readFile(path.join(root, "_headers"), "utf-8"));
  } catch {
    console.warn("No _headers file: no CORS headers will be sent.");
  }

  const server = createServer(async (request, response) => {
    let urlPath = decodeURIComponent(new URL(request.url, "http://x").pathname);
    if (urlPath.endsWith("/")) urlPath += "index.html";
    const file = path.join(root, urlPath);
    const log = (status) => {
      if (!logFile) return;
      appendFileSync(logFile, JSON.stringify({ t: new Date().toISOString(), method: request.method, path: urlPath, status,
        origin: request.headers.origin || null, authorization_sent: Boolean(request.headers.authorization),
        cookie_names: (request.headers.cookie || "").split(";").map((c) => c.split("=")[0].trim()).filter(Boolean) }) + "\n");
    };
    const headers = { ...headersFor(rules, urlPath), "Cache-Control": "no-store" };
    if (!file.startsWith(root + path.sep) || urlPath.includes("\0")) {
      response.writeHead(403, headers).end("forbidden");
      return log(403);
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204, { ...headers, "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Allow-Headers": "Accept" }).end();
      return log(204);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, headers).end("method not allowed");
      return log(405);
    }
    try {
      if (!(await stat(file)).isFile()) throw new Error("not a file");
      const body = await readFile(file);
      response.writeHead(200, { ...headers, "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Content-Length": body.length });
      response.end(request.method === "HEAD" ? undefined : body);
      log(200);
    } catch {
      response.writeHead(404, { ...headers, "Content-Type": "text/plain" }).end("not found");
      log(404);
    }
  });
  server.listen(port, host, () => console.log(`Serving ${root} at http://${host.includes(":") ? `[${host}]` : host}:${port}/`));
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) main();

// A small OpenAI-compatible chat client for Fast mode. It asks for one JSON object, waits
// out rate limits, and gives up on a call after 60 seconds. The key goes only to the
// router, in the Authorization header; it is removed from every error message.

export class ModelError extends Error {
  constructor(message, { status = null, kind = "request" } = {}) {
    super(message);
    this.name = "ModelError";
    this.status = status;
    this.kind = kind; // "request" | "rate_limit" | "timeout" | "parse"
  }
}

const RETRY_STATUS = new Set([429, 503]);
// Statuses a router may use to refuse response_format.
const FORMAT_STATUS = new Set([400, 404, 415, 422]);
const MAX_WAIT_MS = 60_000;

// The first complete {...} block in the text, ignoring code fences and reasoning tags.
export function parseJsonBlock(text) {
  const clean = String(text ?? "").replace(/<think>[\s\S]*?<\/think>/g, "");
  for (let start = clean.indexOf("{"); start >= 0; start = clean.indexOf("{", start + 1)) {
    let depth = 0, inString = false;
    for (let i = start; i < clean.length; i++) {
      const c = clean[i];
      if (inString) {
        if (c === "\\") i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try { return JSON.parse(clean.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  throw new ModelError("The model did not reply with JSON.", { kind: "parse" });
}

function retryDelay(response, attempt) {
  const header = response.headers.get("Retry-After");
  if (header) {
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(ms)) return Math.max(0, ms);
  }
  return 2000 * 2 ** (attempt - 1);
}

export function createModelClient({
  router, model, key,
  fetchImpl = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  timeoutMs = 60_000, maxAttempts = 4,
}) {
  const url = `${router.replace(/\/$/, "")}/chat/completions`;
  const host = new URL(url).host;
  const redact = (text) => (key ? String(text).split(key).join("[key]") : String(text));
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  if (host === "api.anthropic.com") headers["anthropic-dangerous-direct-browser-access"] = "true";

  async function send(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body),
        credentials: "omit", redirect: "error", signal: controller.signal });
      return { response, text: await response.text() };
    } catch (error) {
      if (controller.signal.aborted) throw new ModelError(`${host} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, { kind: "timeout" });
      throw new ModelError(`Could not reach ${host}: ${redact(error.message)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    // messages -> the parsed JSON object. onRetry({status, attempt, waitMs}) reports waits.
    async chatJson(messages, { onRetry } = {}) {
      let asJson = true;
      let attempt = 1;
      for (;;) {
        const body = { model, messages, stream: false };
        if (asJson) body.response_format = { type: "json_object" };
        const { response, text } = await send(body);
        if (response.ok) {
          let content;
          try { content = JSON.parse(text).choices[0].message.content; } catch {
            throw new ModelError(`${host} sent a reply that is not a chat completion.`, { kind: "parse" });
          }
          if (Array.isArray(content)) content = content.map((p) => p?.text || "").join("");
          return parseJsonBlock(content);
        }
        const status = response.status;
        if (asJson && FORMAT_STATUS.has(status)) { asJson = false; continue; }
        if (RETRY_STATUS.has(status)) {
          const waitMs = retryDelay(response, attempt);
          if (attempt >= maxAttempts || waitMs > MAX_WAIT_MS) {
            throw new ModelError(`${host} is rate limiting or busy (HTTP ${status}). Wait a few minutes, or choose another model in ⚙ AI model settings.`, { status, kind: "rate_limit" });
          }
          onRetry?.({ status, attempt, waitMs });
          await sleep(waitMs);
          attempt++;
          continue;
        }
        const hint = status === 401 || status === 403 ? " Check your key in ⚙ AI model settings." : "";
        throw new ModelError(`${host} refused the request (HTTP ${status}).${hint} It said: ${redact(text).slice(0, 200)}`, { status });
      }
    },
  };
}

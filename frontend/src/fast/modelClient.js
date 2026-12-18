// A small OpenAI-compatible chat client for Fast mode. It asks for one JSON object, streams
// the reply, waits out rate limits, and gives up when the model stays silent too long.
// The key goes only to the router, in the Authorization header; it is removed from every
// error message.
//
// Time limits (Fast mode runs outside the agent runtime, so these are its only limits):
//   firstChunkMs  until the model sends anything; reasoning models think before writing
//   idleMs        between pieces of a reply that has started
//   totalMs       for the whole call

export class ModelError extends Error {
  constructor(message, { status = null, kind = "request" } = {}) {
    super(message);
    this.name = "ModelError";
    this.status = status;
    this.kind = kind; // "request" | "rate_limit" | "timeout" | "parse"
  }
}

const RETRY_STATUS = new Set([429, 503]);
// Statuses a router may use to refuse an optional request field.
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

const textOf = (content) => (Array.isArray(content) ? content.map((p) => p?.text || "").join("") : String(content ?? ""));

export function createModelClient({
  router, model, key,
  fetchImpl = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  firstChunkMs = 90_000, idleMs = 30_000, totalMs = 180_000, maxAttempts = 4,
  reasoningEffort = "low",
}) {
  const url = `${router.replace(/\/$/, "")}/chat/completions`;
  const host = new URL(url).host;
  const redact = (text) => (key ? String(text).split(key).join("[key]") : String(text));
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  if (host === "api.anthropic.com") headers["anthropic-dangerous-direct-browser-access"] = "true";
  const seconds = (ms) => Math.round(ms / 1000);

  // Optional fields, dropped one at a time when a router refuses them, and remembered for
  // the next call. Lower reasoning effort makes "thinking" models start writing sooner.
  const optional = { ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}), response_format: { type: "json_object" } };
  function dropRefusedField(errorText) {
    const names = Object.keys(optional);
    const named = names.find((n) => errorText.includes(n) || (n === "reasoning_effort" && /reasoning|thinking/i.test(errorText)));
    const drop = named || names[0];
    if (!drop) return false;
    delete optional[drop];
    return true;
  }

  // One HTTP request. Returns {response, text} for an error status, or {content} for a reply.
  async function send(body, onProgress) {
    const controller = new AbortController();
    let reason = "first";
    let timer = setTimeout(() => { reason = "first"; controller.abort(); }, firstChunkMs);
    const total = setTimeout(() => { reason = "total"; controller.abort(); }, totalMs);
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { reason = "idle"; controller.abort(); }, idleMs);
    };
    try {
      const response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body),
        credentials: "omit", redirect: "error", signal: controller.signal });
      if (!response.ok) return { response, text: await response.text() };
      if (!(response.headers.get("content-type") || "").includes("event-stream")) {
        // A router that ignores stream: true sends one JSON body.
        const text = await response.text();
        let content;
        try { content = textOf(JSON.parse(text).choices[0].message.content); } catch {
          throw new ModelError(`${host} sent a reply that is not a chat completion.`, { kind: "parse" });
        }
        return { content };
      }
      let content = "", buffer = "";
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          // Any line, including ": keep-alive" comments, shows the router is still working.
          if (line) alive();
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          let chunk;
          try { chunk = JSON.parse(payload); } catch { continue; }
          if (chunk.error) {
            const status = Number(chunk.error.code) || null;
            throw new ModelError(`${host} stopped with an error: ${redact(chunk.error.message || "unknown error").slice(0, 200)}`,
              { status, kind: status === 429 ? "rate_limit" : "request" });
          }
          const piece = textOf(chunk.choices?.[0]?.delta?.content);
          if (piece) {
            content += piece;
            onProgress?.(content.length);
          }
        }
      }
      return { content };
    } catch (error) {
      if (controller.signal.aborted) {
        const message = {
          first: `${host} did not start answering within ${seconds(firstChunkMs)} seconds. The model may be busy or thinking for a long time: try again, or choose a faster model in ⚙ AI model settings.`,
          idle: `${host} stopped sending in the middle of its reply (nothing for ${seconds(idleMs)} seconds).`,
          total: `${host} took longer than ${seconds(totalMs)} seconds for one reply.`,
        }[reason];
        throw new ModelError(message, { kind: "timeout" });
      }
      if (error instanceof ModelError) throw error;
      throw new ModelError(`Could not reach ${host}: ${redact(error.message)}`);
    } finally {
      clearTimeout(timer);
      clearTimeout(total);
    }
  }

  return {
    // messages -> the parsed JSON object. onRetry({status, attempt, waitMs}) reports waits;
    // onProgress(characters) reports a reply as it streams in.
    async chatJson(messages, { onRetry, onProgress } = {}) {
      let attempt = 1;
      for (;;) {
        const result = await send({ model, messages, stream: true, ...optional }, onProgress);
        if (result.content !== undefined) return parseJsonBlock(result.content);
        const { response, text } = result;
        const status = response.status;
        if (FORMAT_STATUS.has(status) && dropRefusedField(text)) continue;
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

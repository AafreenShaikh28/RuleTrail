// The ONLY way RuleTrail contacts publisher origins.
//
// Rules, checked before any network activity:
//   - URL must be https, or http on a loopback host (local development).
//   - The origin must be approved in the ConsentStore. Otherwise: ConsentRequiredError,
//     and nothing is sent.
// Request: GET, no credentials, no referrer, redirect "error" (a redirect could reach an
// origin the visitor did not approve), timeout, size cap. Response must be JSON.

export class ConsentRequiredError extends Error {
  constructor(origin) {
    super(`RuleTrail has no permission to contact ${origin}.`);
    this.name = "ConsentRequiredError";
    this.origin = origin;
  }
}

export class FetchFailedError extends Error {
  constructor(message, url) {
    super(message);
    this.name = "FetchFailedError";
    this.url = url;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const DEFAULT_LIMITS = { timeoutMs: 10_000, maxBytes: 2_000_000 };

export function checkUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new FetchFailedError(`Not a valid URL: ${String(url).slice(0, 120)}`, url);
  }
  const loopback = LOOPBACK.has(parsed.hostname);
  if (!(parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))) {
    throw new FetchFailedError(`Refused ${parsed.protocol} URL; publishers must use https.`, url);
  }
  if (parsed.username || parsed.password) {
    throw new FetchFailedError("Refused a URL with embedded credentials.", url);
  }
  return parsed;
}

export async function guardedFetchJson(url, { consent, onEvent = () => {}, fetchImpl = globalThis.fetch, limits = DEFAULT_LIMITS } = {}) {
  const parsed = checkUrl(url);
  if (!consent.isApproved(parsed.origin)) {
    onEvent({ type: "fetch_blocked", origin: parsed.origin, url: parsed.href });
    throw new ConsentRequiredError(parsed.origin);
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  let response;
  try {
    response = await fetchImpl(parsed.href, {
      method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      mode: "cors", signal: controller.signal, headers: { Accept: "application/json" },
    });
  } catch (error) {
    const reason = error.name === "AbortError" ? `timed out after ${limits.timeoutMs} ms` : `network error or redirect (${error.message})`;
    onEvent({ type: "fetch_failed", origin: parsed.origin, url: parsed.href, reason });
    throw new FetchFailedError(`Could not read ${parsed.href}: ${reason}`, parsed.href);
  } finally {
    clearTimeout(timer);
  }
  const fail = (reason) => {
    onEvent({ type: "fetch_failed", origin: parsed.origin, url: parsed.href, reason });
    return new FetchFailedError(`Could not read ${parsed.href}: ${reason}`, parsed.href);
  };
  if (!response.ok) throw fail(`HTTP ${response.status}`);
  const type = response.headers.get("content-type") || "";
  if (!/json|text\/plain/.test(type)) throw fail(`unexpected content type "${type}"`);
  const text = await response.text();
  if (text.length > limits.maxBytes) throw fail(`response larger than ${limits.maxBytes} bytes`);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail("malformed JSON");
  }
  onEvent({ type: "fetched", origin: parsed.origin, url: parsed.href, bytes: text.length, ms: Date.now() - started });
  return data;
}

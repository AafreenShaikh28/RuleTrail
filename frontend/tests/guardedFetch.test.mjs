import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentStore } from "../src/consent/consentStore.js";
import { ConsentRequiredError, FetchFailedError, guardedFetchJson } from "../src/networking/guardedFetch.js";

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options });
    const r = responses[url];
    if (r instanceof Error) throw r;
    if (!r) return new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(r.body, { status: r.status || 200, headers: { "content-type": r.type || "application/json" } });
  };
  return { impl, calls };
}

const APPROVED = "https://state.example";
const consent = new ConsentStore();
consent.record(APPROVED, "approved", "test");
consent.record("https://denied.example", "denied", "test");

test("approved origin: JSON returned, request carries no credentials and refuses redirects", async () => {
  const { impl, calls } = fakeFetch({ [`${APPROVED}/a.json`]: { body: '{"ok":1}' } });
  const events = [];
  assert.deepEqual(await guardedFetchJson(`${APPROVED}/a.json`, { consent, fetchImpl: impl, onEvent: (e) => events.push(e) }), { ok: 1 });
  assert.equal(calls[0].options.credentials, "omit");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[0].options.referrerPolicy, "no-referrer");
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.equal(events.at(-1).type, "fetched");
});

test("undecided and denied origins are never contacted", async () => {
  for (const url of ["https://unknown.example/a.json", "https://denied.example/a.json"]) {
    const { impl, calls } = fakeFetch({});
    await assert.rejects(guardedFetchJson(url, { consent, fetchImpl: impl }), ConsentRequiredError);
    assert.equal(calls.length, 0);
  }
});

test("approval is origin-specific: another port or scheme is a different origin", async () => {
  const { impl, calls } = fakeFetch({});
  await assert.rejects(guardedFetchJson("https://state.example:8443/a.json", { consent, fetchImpl: impl }), ConsentRequiredError);
  await assert.rejects(guardedFetchJson("http://state.example/a.json", { consent, fetchImpl: impl }), FetchFailedError);
  assert.equal(calls.length, 0);
});

test("http is refused except on loopback; credentials in URLs are refused", async () => {
  const local = new ConsentStore();
  local.record("http://127.0.0.1:8081", "approved", "dev");
  const { impl } = fakeFetch({ "http://127.0.0.1:8081/t.json": { body: "[]" } });
  assert.deepEqual(await guardedFetchJson("http://127.0.0.1:8081/t.json", { consent: local, fetchImpl: impl }), []);
  await assert.rejects(guardedFetchJson("https://user:pw@state.example/a.json", { consent, fetchImpl: impl }), /credentials/);
  await assert.rejects(guardedFetchJson("javascript:alert(1)", { consent, fetchImpl: impl }), FetchFailedError);
});

test("malformed JSON, HTTP errors, wrong content type and oversize bodies fail visibly", async () => {
  const { impl } = fakeFetch({
    [`${APPROVED}/bad.json`]: { body: "{not json" },
    [`${APPROVED}/500.json`]: { body: "{}", status: 500 },
    [`${APPROVED}/page.json`]: { body: "<html>", type: "text/html" },
    [`${APPROVED}/big.json`]: { body: JSON.stringify("x".repeat(100)) },
  });
  await assert.rejects(guardedFetchJson(`${APPROVED}/bad.json`, { consent, fetchImpl: impl }), /malformed JSON/);
  await assert.rejects(guardedFetchJson(`${APPROVED}/500.json`, { consent, fetchImpl: impl }), /HTTP 500/);
  await assert.rejects(guardedFetchJson(`${APPROVED}/page.json`, { consent, fetchImpl: impl }), /content type/);
  await assert.rejects(guardedFetchJson(`${APPROVED}/big.json`, { consent, fetchImpl: impl, limits: { timeoutMs: 1000, maxBytes: 50 } }), /larger than/);
});

test("network errors and redirects (TypeError from redirect:error) fail visibly", async () => {
  const { impl } = fakeFetch({ [`${APPROVED}/r.json`]: new TypeError("Failed to fetch") });
  await assert.rejects(guardedFetchJson(`${APPROVED}/r.json`, { consent, fetchImpl: impl }), /network error or redirect/);
});

test("timeouts abort the request", async () => {
  const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  await assert.rejects(guardedFetchJson(`${APPROVED}/slow.json`, { consent, fetchImpl: hang, limits: { timeoutMs: 20, maxBytes: 1000 } }), /timed out/);
});

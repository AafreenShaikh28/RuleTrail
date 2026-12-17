// A minimal Chrome DevTools Protocol client for the end-to-end test: launch headless
// Chrome, open isolated pages, evaluate scripts, take screenshots. No npm packages
// (Node 22's built-in WebSocket).

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
].filter(Boolean);

export class Browser {
  static async launch({ headless = true } = {}) {
    const executable = CHROME_PATHS.find((p) => fs.existsSync(p));
    if (!executable) throw new Error("No Chrome found. Set CHROME_PATH.");
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ruletrail-e2e-"));
    const args = [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
      "--disable-extensions", "--disable-background-networking", "--disable-sync", "--window-size=1400,1000", "about:blank"];
    if (headless) args.unshift("--headless=new");
    const child = spawn(executable, args, { stdio: "ignore" });
    const portFile = path.join(profile, "DevToolsActivePort");
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
    if (!fs.existsSync(portFile)) { child.kill(); throw new Error("Chrome did not start."); }
    const [port, wsPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
    const browser = new Browser(child, profile);
    await browser.connect(`ws://127.0.0.1:${port}${wsPath}`);
    return browser;
  }

  constructor(child, profile) {
    this.child = child;
    this.profile = profile;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
  }

  connect(url) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const waiter = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) waiter?.reject(new Error(`${message.error.message} (${waiter.method})`));
        else waiter?.resolve(message.result);
      } else {
        for (const listener of this.listeners) listener(message);
      }
    });
    return new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }

  // A page in its own browser context: no storage or cookies shared with other pages.
  async newPage() {
    const { browserContextId } = await this.send("Target.createBrowserContext");
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this, sessionId);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    return page;
  }

  async close() {
    const exited = new Promise((resolve) => (this.child.exitCode !== null ? resolve() : this.child.once("exit", resolve)));
    try { await this.send("Browser.close"); } catch {}
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    this.child.kill();
    // Chrome may still be flushing its profile; a leftover temp folder is harmless.
    try { fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
}

export class Page {
  constructor(browser, sessionId) {
    this.browser = browser;
    this.sessionId = sessionId;
    this.errors = [];
    browser.listeners.add((message) => {
      if (message.sessionId !== sessionId) return;
      if (message.method === "Runtime.exceptionThrown") this.errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        this.errors.push(message.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });
  }

  send(method, params) {
    return this.browser.send(method, params, this.sessionId);
  }

  async goto(url, { beforeLoad } = {}) {
    if (beforeLoad) await this.send("Page.addScriptToEvaluateOnNewDocument", { source: beforeLoad });
    await this.send("Page.navigate", { url });
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }

  // Evaluate until the expression returns a truthy value.
  async waitFor(expression, { timeoutMs = 30000, what = expression } = {}) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      let value = null;
      try { value = await this.evaluate(expression); } catch {}
      if (value) return value;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  async screenshot(file) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
  }
}

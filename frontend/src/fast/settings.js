// The visitor's model settings for Fast mode: the same key, router and model the runtime's
// "AI model settings" panel saves, read at the moment of asking. The reading functions come
// from the vendored runtime (byok.js) and are passed in, so nothing there is changed.
//
// Defaults follow the runtime: an empty router means the site's BYOK router from its
// manifest, and an empty model means the network's model.

export function readModelSettings({ byok, manifest, network, publisherOrigins = [] }) {
  const setup = byok.loadTabByokSetup(byok.getSelectedByokProfile());
  const key = setup.key || "";
  const router = String(setup.router || manifest?.llm_router?.byok_router || "").replace(/\/$/, "");
  const model = String(setup.model || network?.llm_config?.model_name || "").trim();
  if (!key || key === "demo") {
    return { ok: false, reason: "Add your AI provider key first: open ⚙ AI model settings, paste the key, then Save and start." };
  }
  if (!router || !model) return { ok: false, reason: "Choose a provider and a model in ⚙ AI model settings." };
  let url;
  try { url = new URL(router); } catch { return { ok: false, reason: "The provider URL in ⚙ AI model settings is not a valid address." }; }
  // The key must never reach a publisher.
  if (publisherOrigins.includes(url.origin)) return { ok: false, reason: "The provider URL points at a publisher's site. RuleTrail will not send your key there." };
  return { ok: true, key, router, model };
}

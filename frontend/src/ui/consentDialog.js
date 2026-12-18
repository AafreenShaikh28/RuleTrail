// RuleTrail's consent dialog for direct retrieval. Opened by site.js when the runtime
// asks to confirm website_request_source_access. The visitor allows or denies EACH
// origin; nothing is pre-checked. "Allow none" denies every listed origin.
// Escape or "Decide later" cancels: resolves null, nothing is recorded and nothing is
// contacted. "Allow checked" is disabled until at least one box is ticked, so it can never
// silently record a denial of every origin (that is what "Allow none" is for).
import { el } from "./dom.js";

export function openConsentDialog({ args, sources, consent, reasonLabel = "The assistant's stated reason: " }) {
  return new Promise((resolve) => {
    const rows = args.sources.map((id) => {
      const source = sources.find((s) => s.id === id);
      const origin = source ? new URL(source.base_url).origin : "(unknown source)";
      const box = el("input", { type: "checkbox", id: `consent-${id}`, disabled: !source });
      if (source && consent.status(origin) === "approved") box.checked = true;
      return { id, source, origin, box };
    });
    const dialog = el("dialog", { class: "consent-dialog", "aria-labelledby": "consent-title" });
    const allowChecked = el("button", { type: "button", class: "primary",
      onclick: () => finish(rows.filter((r) => r.box.checked).map((r) => r.id)) });
    const updateAllowChecked = () => {
      const n = rows.filter((r) => r.box.checked).length;
      allowChecked.disabled = n === 0;
      allowChecked.textContent = n === 0 ? "Allow checked" : `Allow checked (${n})`;
    };
    for (const r of rows) r.box.addEventListener("change", updateAllowChecked);
    updateAllowChecked();
    const heading = el("h2", { id: "consent-title", tabindex: "-1", text: "Allow RuleTrail to read these publishers?" });
    const cancel = () => {
      dialog.close();
      dialog.remove();
      resolve(null);
    };
    const finish = (approvedIds) => {
      const approved = rows.filter((r) => r.source && approvedIds.includes(r.id)).map((r) => r.id);
      const denied = rows.filter((r) => !approved.includes(r.id) && r.source).map((r) => r.id);
      dialog.close();
      dialog.remove();
      resolve({ approved, denied });
    };
    dialog.append(
      heading,
      el("p", { class: "consent-reason" }, el("strong", { text: reasonLabel }), args.reason),
      el("p", { text: "Your browser will request public rulebook files (index and selected sections) directly from each origin you allow. These sites learn your IP address and which sections were read. Your AI key is never sent to them." }),
      el("ul", { class: "consent-list" }, rows.map((r) => el("li", {},
        el("label", { for: `consent-${r.id}`, style: r.source ? `--source:${r.source.color}` : null }, r.box, " ",
          el("span", { class: "swatch", "aria-hidden": "true" }), " ",
          el("span", { class: "consent-label", text: r.source ? r.source.label : r.id }), " ",
          el("code", { text: r.origin }), r.source ? ` (${r.source.level})` : " — not in RuleTrail's directory")))),
      args.section_budget ? el("p", { class: "consent-budget", text: `Read budget for this question: at most ${args.section_budget} sections.` }) : null,
      el("div", { class: "consent-buttons" },
        allowChecked,
        el("button", { type: "button", onclick: () => finish(rows.filter((r) => r.source).map((r) => r.id)), text: "Allow all listed" }),
        el("button", { type: "button", class: "decline", onclick: () => finish([]), text: "Allow none" }),
        el("button", { type: "button", class: "quiet later", onclick: cancel, text: "Decide later" })),
      el("p", { class: "consent-note", text: "Decide later (or Escape) closes this without recording anything; nothing is contacted." }),
    );
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      cancel();
    });
    document.body.append(dialog);
    dialog.showModal();
    heading.focus();
  });
}

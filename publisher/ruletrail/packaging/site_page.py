"""Write index.html: the human-readable rulebook plus its assistant. All text is escaped."""
from __future__ import annotations

from html import escape

from ..tree_builder import Section

PAGE_CSS = """
:root { --ink:#1b1f24; --muted:#59636e; --line:#d8dee4; --paper:#fbfaf7; --accent:THEME; }
* { box-sizing: border-box; }
body { margin:0; font:16px/1.6 Georgia, "Iowan Old Style", serif; color:var(--ink); background:var(--paper); }
header.masthead { border-top:6px solid var(--accent); background:#fff; border-bottom:1px solid var(--line); padding:1.5rem clamp(1rem,4vw,3rem); }
header.masthead h1 { margin:.2rem 0; font-size:clamp(1.5rem,3vw,2.2rem); }
.meta { font:14px/1.5 system-ui, sans-serif; color:var(--muted); }
.synthetic { background:#fff4d6; border:1px solid #e0b84a; padding:.6rem 1rem; font:600 14px system-ui, sans-serif; margin:1rem clamp(1rem,4vw,3rem); }
.layout { display:grid; grid-template-columns:minmax(14rem,18rem) 1fr; gap:2rem; padding:1rem clamp(1rem,4vw,3rem) 3rem; }
nav.toc { font:14px/1.4 system-ui, sans-serif; position:sticky; top:1rem; align-self:start; max-height:90vh; overflow:auto; }
nav.toc ol { list-style:none; padding-left:.8rem; margin:.2rem 0; } nav.toc > ol { padding-left:0; }
nav.toc a { color:var(--ink); text-decoration:none; } nav.toc a:hover { text-decoration:underline; }
article section.rule { background:#fff; border:1px solid var(--line); border-radius:6px; padding:1rem 1.25rem; margin:0 0 1rem; }
section.rule h2, section.rule h3, section.rule h4 { margin:.1rem 0 .4rem; font-size:1.1rem; }
.rule-meta { font:12px/1.4 ui-monospace, monospace; color:var(--muted); }
.rule-text { white-space:pre-line; }
.files { font:14px system-ui, sans-serif; }
@media (max-width: 760px) { .layout { grid-template-columns:1fr; } nav.toc { position:static; max-height:none; } }
"""


def toc(sections: list[Section]) -> str:
    by_id = {s.id: s for s in sections}

    def items(ids):
        return "".join(
            f'<li><a href="#sec-{escape(s.id)}">{escape((s.number + " ") if s.number else "")}{escape(s.title)}</a>'
            + (f"<ol>{items(s.child_ids)}</ol>" if s.child_ids else "") + "</li>"
            for s in (by_id[i] for i in ids))
    return f"<ol>{items([s.id for s in sections if s.parent_id is None])}</ol>"


def section_html(section: Section) -> str:
    level = min(section.level + 1, 4)
    pages = "" if section.page_start is None else (
        f" · page {section.page_start}" if section.page_start == section.page_end else f" · pages {section.page_start}–{section.page_end}")
    number = escape(section.number + " ") if section.number else ""
    return (f'<section class="rule" id="sec-{escape(section.id)}">'
            f"<h{level}>{number}{escape(section.title)}</h{level}>"
            f'<div class="rule-meta">id {escape(section.id)}{pages} · sha256 {section.hash[:12]}…</div>'
            f'<div class="rule-text">{escape(section.text)}</div></section>')


def build_index_html(config: dict, sections: list[Section], source_name: str, network: str) -> str:
    doc, pub, terms = config["document"], config["publisher"], config["terms"]
    theme = (config.get("site") or {}).get("theme_color", "#1f4e5f")
    synthetic = ('<p class="synthetic" role="note">Synthetic demonstration rulebook for a fictional jurisdiction. '
                 "This is not real law.</p>") if doc.get("synthetic") else ""
    official = (f' · <a href="{escape(doc["official_url"])}">official source</a>') if doc.get("official_url") else ""
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(doc["title"])} — {escape(pub["name"])}</title>
<meta name="description" content="{escape(doc["title"])}, published as an open agentic website with RuleTrail.">
<link rel="agent-manifest" href="./agent-manifest.json">
<link rel="stylesheet" href="page.css">
<link rel="stylesheet" href="assistant.css">
<script type="module" src="site.js"></script>
</head>
<body>
<header class="masthead">
  <div class="meta">{escape(pub["name"])} · {escape(pub["jurisdiction"]["name"])} ({escape(pub["jurisdiction"]["level"])})</div>
  <h1>{escape(doc["title"])}</h1>
  <div class="meta">Version {escape(doc["version"])} · effective {escape(doc["effective_date"])}{official}</div>
  <div class="meta">Reuse: {escape(terms["license"])} — {escape(terms["attribution"])}{(" — " + escape(terms["reuse"])) if terms.get("reuse") else ""}</div>
</header>
{synthetic}
<div class="layout">
  <nav class="toc" aria-label="Sections">{toc(sections)}
    <p class="files">Machine-readable: <a href="ruletrail/tree.json">tree</a> · <a href="ruletrail/refs.json">references</a> ·
    <a href="ruletrail/authority.json">authority</a> · <a href="agent-manifest.json">agent manifest</a> ·
    <a href="{escape(source_name)}">original document</a></p>
  </nav>
  <main>
    <article>{"".join(section_html(s) for s in sections)}</article>
    <section id="assistant" class="assistant" aria-labelledby="assistant-heading">
      <h2 id="assistant-heading">Ask this rulebook</h2>
      <p>The librarian answers from this rulebook only, with exact quotes and section ids. Other agent sites can run its network ({escape(network)}).</p>
      <p class="assistant-note">Your messages and this rulebook's text go to the LLM provider you choose in the settings below.</p>
      <p id="assistant-status" role="status">Connecting the assistant… If this message stays, the assistant could not load. You can still read the rulebook.</p>
      <div id="agent-app">
        <div data-ns-slot="header"></div>
        <div class="assistant-panels"><div data-ns-slot="chat"></div><div data-ns-slot="agents"></div></div>
        <div data-ns-slot="settings"></div>
      </div>
    </section>
  </main>
</div>
</body>
</html>
""", PAGE_CSS.replace("THEME", theme)

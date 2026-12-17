"""Build a complete publisher bundle from a document and publisher.yaml.

Order: config → parse → sections/tree → references → data files → agent files →
runtime copy → build_network.mjs (the reference runtime's own parser and validator).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from importlib import resources
from pathlib import Path

from .. import __version__
from ..config import load_config, network_name
from ..document_parser.markdown_parser import parse_markdown
from ..document_parser.model import DocumentError
from ..document_parser.pdf_parser import parse_pdf
from ..reference_extractor import ExternalRulebook, extract_references
from ..tree_builder import build_sections
from . import agent_files
from .data_files import write_data_files
from .site_page import build_index_html

TEMPLATE_FILES = {"rulebook-actions.js": "rulebook-actions.js", "canonical.js": "canonical.js",
                  "site-actions.js": "site-actions.js", "bridge-actions.js": "bridge/bridge-actions.js"}


class BuildError(RuntimeError):
    pass


def find_vendor_dir(explicit: Path | None = None) -> Path:
    candidates = [explicit, Path(os.environ["RULETRAIL_VENDOR_DIR"]) if os.environ.get("RULETRAIL_VENDOR_DIR") else None,
                  Path(__file__).resolve().parents[3] / "vendor" / "agentify-website"]
    for candidate in candidates:
        if candidate and (candidate / "runtime" / "index.js").is_file() and (candidate / "scripts" / "build_network.mjs").is_file():
            return candidate
    raise BuildError("Cannot find the vendored agentify-website runtime. Pass --vendor-dir or set RULETRAIL_VENDOR_DIR "
                     "to a folder containing runtime/ and scripts/build_network.mjs.")


def parse_document(path: Path):
    suffix = path.suffix.lower()
    if not path.is_file():
        raise DocumentError(f"Input document not found: {path}")
    if suffix in (".md", ".markdown"):
        title, raw = parse_markdown(path.read_text("utf-8"))
        return title, raw, None
    if suffix == ".pdf":
        title, raw = parse_pdf(path)
        from pypdf import PdfReader
        return title, raw, len(PdfReader(str(path)).pages)
    raise DocumentError(f"Unsupported input type '{suffix}'. Use a .pdf, .md or .markdown file.")


def load_external_rulebooks(config: dict, config_dir: Path, allow_missing: bool = False) -> tuple[list[ExternalRulebook], list[dict]]:
    """allow_missing: a peer bundle not built yet leaves its references 'declared' (first pass of a
    circular build) instead of failing."""
    books, published = [], []
    for entry in config.get("external_rulebooks") or []:
        section_ids = None
        if entry.get("bundle_path"):
            tree_path = (config_dir / entry["bundle_path"] / "ruletrail" / "tree.json").resolve()
            if not tree_path.is_file():
                if not allow_missing:
                    raise BuildError(f"external_rulebooks: no tree.json at {tree_path} "
                                     "(build that rulebook first, or pass --allow-missing-peers)")
                books.append(ExternalRulebook(entry["publisher_id"], entry["aliases"], None))
                published.append({k: entry[k] for k in ("publisher_id", "aliases", "site_url") if k in entry})
                continue
            ids = set()
            stack = list(json.loads(tree_path.read_text("utf-8"))["nodes"])
            while stack:
                node = stack.pop()
                ids.add(node["id"])
                stack.extend(node["children"])
            section_ids = ids
        books.append(ExternalRulebook(entry["publisher_id"], entry["aliases"], section_ids))
        published.append({k: entry[k] for k in ("publisher_id", "aliases", "site_url") if k in entry})
    return books, published


def prepare_output(out: Path, force: bool) -> None:
    if out.exists() and any(out.iterdir()):
        if not force:
            raise BuildError(f"{out} is not empty. Use --force to replace an existing RuleTrail bundle.")
        if not (out / "ruletrail" / "publisher.json").is_file():
            raise BuildError(f"{out} is not empty and is not a RuleTrail bundle; refusing to delete it.")
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)


def run_network_build(out: Path, vendor: Path, network: str, node: str) -> str:
    command = [node, str(vendor / "scripts" / "build_network.mjs"), f"{network}.hocon", "--manifest", "agent-manifest.json"]
    try:
        result = subprocess.run(command, cwd=out, capture_output=True, text=True, timeout=120)
    except FileNotFoundError as error:
        raise BuildError(f"Node.js 22+ is required to build the agent network ('{node}' not found).") from error
    if result.returncode != 0:
        raise BuildError(f"build_network.mjs failed:\n{result.stdout}\n{result.stderr}")
    return result.stdout


def build_bundle(input_path: Path, config_path: Path, out: Path, *, vendor_dir: Path | None = None,
                 node: str = "node", force: bool = False, allow_missing_peers: bool = False) -> dict:
    config = load_config(config_path)
    vendor = find_vendor_dir(vendor_dir)
    doc_title, raw_sections, page_count = parse_document(input_path)
    sections = build_sections(raw_sections)
    books, published_books = load_external_rulebooks(config, config_path.parent, allow_missing_peers)
    refs = extract_references(sections, books)
    network = network_name(config)

    prepare_output(out, force)
    source_name = "source" + input_path.suffix.lower()
    shutil.copyfile(input_path, out / source_name)

    generator = f"ruletrail-publisher {__version__}"
    write_data_files(out, config, doc_title, sections, refs, published_books, source_name, page_count,
                     network, agent_files.FRONT_MAN, generator)

    top_titles = [s.title for s in sections if s.parent_id is None]
    network_data = agent_files.build_network(config, network, top_titles)
    (out / f"{network}.hocon").write_text(agent_files.network_hocon_text(network_data, network), "utf-8")
    (out / "agent-manifest.json").write_text(json.dumps(agent_files.build_manifest(config, network, network_data), indent=2, ensure_ascii=False) + "\n", "utf-8")
    (out / "links.json").write_text(json.dumps(agent_files.links_json(network), indent=2) + "\n", "utf-8")
    greeting = f"I answer questions about {config['document']['title']} with exact quotes and section ids."
    (out / "site.js").write_text(agent_files.build_site_js((vendor / "templates" / "site.js").read_text("utf-8"), greeting), "utf-8")
    shutil.copyfile(vendor / "templates" / "assistant.css", out / "assistant.css")
    html, css = build_index_html(config, sections, source_name, network)
    (out / "index.html").write_text(html, "utf-8")
    (out / "page.css").write_text(css, "utf-8")
    (out / "_headers").write_text(agent_files.CLOUDFLARE_HEADERS, "utf-8")
    templates = resources.files("ruletrail").joinpath("templates")
    for source, target in TEMPLATE_FILES.items():
        (out / target).parent.mkdir(parents=True, exist_ok=True)
        (out / target).write_text(templates.joinpath(source).read_text("utf-8"), "utf-8")
    shutil.copytree(vendor / "runtime", out / "runtime")

    network_log = run_network_build(out, vendor, network, node)
    statuses = {}
    for ref in refs:
        statuses[ref["status"]] = statuses.get(ref["status"], 0) + 1
    return {"output": str(out), "network": network, "sections": len(sections), "pages": page_count,
            "references": len(refs), "reference_status": statuses, "network_build": network_log}

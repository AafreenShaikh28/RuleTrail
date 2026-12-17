"""ruletrail validate: check a built bundle from the files on disk.

Nothing reported by `build` is trusted: hashes are recomputed, ids re-collected,
and the reference runtime's build script re-checks the network (--check mode).
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

from ..hashing import section_hash
from ..schemas import schema_errors

REQUIRED_FILES = [
    "index.html", "agent-manifest.json", "links.json", "site.js", "site-actions.js", "rulebook-actions.js",
    "canonical.js", "assistant.css", "_headers", "bridge/bridge-actions.js", "bridge/action-bridge.html",
    "bridge/agent-manifest.json", "runtime/index.js", "ruletrail/publisher.json", "ruletrail/tree.json",
    "ruletrail/refs.json", "ruletrail/authority.json",
]
SECRET_PATTERNS = re.compile(r"\b(sk-(?:or-|proj-|ant-)?[A-Za-z0-9_-]{20,}|otk_[A-Za-z0-9_]{16,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,})")


@dataclass
class Report:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    passed: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors

    def check(self, name: str, problems: list[str]) -> None:
        if problems:
            self.errors.extend(f"{name}: {p}" for p in problems)
        else:
            self.passed.append(name)

    def lines(self) -> list[str]:
        out = [f"PASS  {p}" for p in self.passed] + [f"WARN  {w}" for w in self.warnings] + [f"FAIL  {e}" for e in self.errors]
        out.append(f"Result: {'PASS' if self.ok else 'FAIL'} ({len(self.passed)} checks passed, "
                   f"{len(self.warnings)} warnings, {len(self.errors)} errors)")
        return out


def read_json(path: Path, problems: list[str]):
    try:
        return json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        problems.append(f"missing {path.name}")
    except json.JSONDecodeError as error:
        problems.append(f"{path.name} is not valid JSON: {error}")
    return None


def walk(nodes, parent=None):
    for node in nodes:
        yield node, parent
        yield from walk(node["children"], node)


def validate_bundle(bundle: Path, node: str = "node", vendor_dir: Path | None = None) -> Report:
    report = Report()
    if not bundle.is_dir():
        report.errors.append(f"{bundle} is not a folder")
        return report

    report.check("required files", [f"missing {f}" for f in REQUIRED_FILES if not (bundle / f).is_file()])

    # Schemas for the RuleTrail data files.
    problems: list[str] = []
    data = {}
    for name in ("publisher", "tree", "refs", "authority"):
        data[name] = read_json(bundle / "ruletrail" / f"{name}.json", problems)
        if data[name] is not None:
            problems += [f"{name}.json {e}" for e in schema_errors(name, data[name])]
    report.check("data file schemas", problems)
    if any(data[name] is None for name in data):
        return report
    publisher, tree, refs = data["publisher"], data["tree"], data["refs"]

    # Section ids, section files, hashes.
    problems = []
    nodes = list(walk(tree["nodes"]))
    ids = [n["id"] for n, _ in nodes]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    if duplicates:
        problems.append(f"duplicate section ids: {duplicates}")
    if tree["section_count"] != len(ids):
        problems.append(f"tree.json section_count {tree['section_count']} but {len(ids)} nodes")
    section_dir = bundle / "ruletrail" / "sections"
    files = {p.stem for p in section_dir.glob("*.json")} if section_dir.is_dir() else set()
    problems += [f"tree node {i} has no section file" for i in sorted(set(ids) - files)]
    problems += [f"section file {i}.json is not in tree.json" for i in sorted(files - set(ids))]
    sections = {}
    for node_data, parent in nodes:
        section = read_json(section_dir / f"{node_data['id']}.json", problems)
        if section is None:
            continue
        sections[node_data["id"]] = section
        problems += [f"sections/{node_data['id']}.json {e}" for e in schema_errors("section", section)]
        actual = section_hash(section.get("text", ""))
        if actual != node_data["hash"] or actual != section.get("hash"):
            problems.append(f"{node_data['id']}: hash mismatch (text hashes to {actual[:12]}…, tree says {node_data['hash'][:12]}…)")
        if section.get("parent") != (parent["id"] if parent else None):
            problems.append(f"{node_data['id']}: parent {section.get('parent')} does not match tree")
        if section.get("children") != [c["id"] for c in node_data["children"]]:
            problems.append(f"{node_data['id']}: children do not match tree")
    report.check("section ids, files and hashes", problems)

    # Page ranges.
    problems = []
    page_count = tree.get("page_count")
    for node_data, parent in nodes:
        pages = node_data["pages"]
        if pages is None:
            continue
        start, end = pages
        if start > end:
            problems.append(f"{node_data['id']}: page range {start}-{end} is reversed")
        if page_count and end > page_count:
            problems.append(f"{node_data['id']}: page {end} is past the last page ({page_count})")
        if parent and parent["pages"] and not (parent["pages"][0] <= start and end <= parent["pages"][1]):
            problems.append(f"{node_data['id']}: pages {start}-{end} fall outside parent {parent['id']}")
    report.check("page ranges", problems)

    # Cross-references.
    problems = []
    ref_ids = set()
    for ref in refs["refs"]:
        ref_ids.add(ref["id"])
        if ref["from"] not in sections:
            problems.append(f"{ref['id']}: from-section {ref['from']} does not exist")
        elif ref["id"] not in sections[ref["from"]]["refs_out"]:
            problems.append(f"{ref['id']}: not listed in {ref['from']}.refs_out")
        if ref["kind"] == "internal":
            exists = ref["target_section"] in sections
            if ref["status"] == "resolved" and not exists:
                problems.append(f"{ref['id']}: marked resolved but {ref['target_section']} does not exist")
            if ref["status"] == "unresolved" and exists:
                problems.append(f"{ref['id']}: marked unresolved but {ref['target_section']} exists")
        if ref["kind"] == "external_unknown" and ref["status"] != "unresolved":
            problems.append(f"{ref['id']}: an unknown rulebook cannot be resolved")
    for section_id, section in sections.items():
        problems += [f"{section_id}.refs_out lists unknown ref {r}" for r in section["refs_out"] if r not in ref_ids]
    report.check("cross-references", problems)
    unresolved = [r for r in refs["refs"] if r["status"] == "unresolved"]
    if unresolved:
        report.warnings.append(f"{len(unresolved)} unresolved reference(s) kept as unresolved: "
                               + ", ".join(f"{r['from']}→{r['target_section']} ({r['reason']})" for r in unresolved[:5]))

    # Source document and metadata.
    problems = []
    source = bundle / publisher["document"]["source_file"]
    if not source.is_file():
        problems.append(f"source document {source.name} is missing")
    elif hashlib.sha256(source.read_bytes()).hexdigest() != publisher["document"]["source_sha256"]:
        problems.append(f"{source.name} does not match source_sha256 in publisher.json")
    report.check("source document", problems)

    # Agent manifest and network.
    problems = []
    manifest = read_json(bundle / "agent-manifest.json", problems)
    network_data = None
    if manifest:
        entries = manifest.get("networks") or []
        names = [e.get("name") for e in entries]
        if publisher["network"]["name"] not in names:
            problems.append(f"manifest does not list network {publisher['network']['name']}")
        for entry in entries:
            for key in ("name", "front_man", "hocon"):
                if not isinstance(entry.get(key), str) or not entry[key]:
                    problems.append(f"manifest network entry lacks {key}")
            hocon_path = bundle / str(entry.get("hocon", ""))
            if not hocon_path.is_file():
                problems.append(f"manifest hocon {entry.get('hocon')} does not resolve to a file")
                continue
            network_data = read_json(hocon_path, problems)
            if network_data:
                agents = {t["name"]: t for t in network_data.get("tools", [])}
                if entry.get("front_man") not in agents:
                    problems.append(f"front_man {entry.get('front_man')} is not in the network")
                for agent in agents.values():
                    for tool in agent.get("tools", []):
                        if isinstance(tool, str) and tool not in agents and not tool.startswith("http"):
                            problems.append(f"{agent['name']} lists unknown tool {tool}")
        actions = manifest.get("actions") or {}
        for key in ("module", "bridge"):
            if actions.get(key) and not (bundle / actions[key]).is_file():
                problems.append(f"actions.{key} {actions[key]} does not resolve")
    report.check("agent manifest and network", problems)

    # Secrets and CORS headers.
    leaks = []
    for path in [bundle / "agent-manifest.json", bundle / "links.json", *bundle.glob("*.network.json"), *bundle.glob("ruletrail/*.json")]:
        if path.is_file() and SECRET_PATTERNS.search(path.read_text("utf-8", errors="replace")):
            leaks.append(f"possible API key in {path.relative_to(bundle)}")
    report.check("no API keys in public files", leaks)
    headers = (bundle / "_headers").read_text("utf-8") if (bundle / "_headers").is_file() else ""
    report.check("CORS headers file", [] if "Access-Control-Allow-Origin: *" in headers else ["_headers lacks Access-Control-Allow-Origin: *"])

    # The reference runtime's own network check.
    if network_data is not None:
        from ..packaging.bundle import BuildError, find_vendor_dir
        try:
            vendor = find_vendor_dir(vendor_dir)
            network = publisher["network"]["name"]
            result = subprocess.run([node, str(vendor / "scripts" / "build_network.mjs"), f"{network}.hocon",
                                     "--manifest", "agent-manifest.json", "--check"],
                                    cwd=bundle, capture_output=True, text=True, timeout=120)
            report.check("reference network check (build_network.mjs --check)",
                         [] if result.returncode == 0 else [(result.stdout + result.stderr).strip()[-800:]])
        except (BuildError, FileNotFoundError) as error:
            report.warnings.append(f"reference network check skipped: {error}")
    return report

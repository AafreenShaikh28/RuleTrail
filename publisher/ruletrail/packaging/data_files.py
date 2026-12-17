"""Write the RuleTrail data files: ruletrail/{publisher,tree,refs,authority}.json and sections/."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from ..tree_builder import Section, build_tree

HASH_RULE = "sha256 of UTF-8 text after: NFC; CRLF/CR->LF; strip trailing spaces/tabs per line; strip leading/trailing newlines"
AUTHORITY_STATEMENT = ("These relations are declared by the publisher of this rulebook. They are not "
                       "independently established, and they are not legal advice.")


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_data_files(out: Path, config: dict, doc_title: str | None, sections: list[Section], refs: list[dict],
                     external_rulebooks: list[dict], source_name: str, page_count: int | None,
                     network: str, front_man: str, generator: str) -> None:
    data = out / "ruletrail"
    publisher_id = config["publisher"]["id"]
    refs_by_section: dict[str, list[str]] = {}
    for ref in refs:
        refs_by_section.setdefault(ref["from"], []).append(ref["id"])

    for section in sections:
        write_json(data / "sections" / f"{section.id}.json", {
            "id": section.id, "number": section.number, "title": section.title, "path": section.path,
            "pages": None if section.page_start is None else [section.page_start, section.page_end],
            "text": section.text, "hash": section.hash, "parent": section.parent_id,
            "children": section.child_ids, "refs_out": refs_by_section.get(section.id, []),
        })

    write_json(data / "tree.json", {
        "format": "ruletrail-tree/1", "publisher_id": publisher_id,
        "title": config["document"]["title"] or doc_title, "page_count": page_count,
        "section_count": len(sections), "hash_rule": HASH_RULE, "summary_method": "first_sentence",
        "nodes": build_tree(sections),
    })
    write_json(data / "refs.json", {
        "format": "ruletrail-refs/1", "publisher_id": publisher_id,
        "external_rulebooks": external_rulebooks, "refs": refs,
    })
    write_json(data / "authority.json", {
        "format": "ruletrail-authority/1", "publisher_id": publisher_id,
        "jurisdiction": config["publisher"]["jurisdiction"],
        "document": {k: config["document"][k] for k in ("title", "version", "effective_date")},
        "relations": (config.get("authority") or {}).get("relations", []),
        "statement": AUTHORITY_STATEMENT,
    })
    document = dict(config["document"])
    document.update({"source_file": source_name, "source_sha256": file_sha256(out / source_name),
                     "synthetic": bool(config["document"].get("synthetic", False)), "page_count": page_count})
    write_json(data / "publisher.json", {
        "format": "ruletrail-bundle/1", "publisher": config["publisher"], "document": document,
        "terms": config["terms"], "network": {"name": network, "front_man": front_man},
        "files": {"tree": "ruletrail/tree.json", "refs": "ruletrail/refs.json", "authority": "ruletrail/authority.json",
                  "sections": "ruletrail/sections/{id}.json", "source": source_name, "manifest": "agent-manifest.json"},
        "generated_by": generator,
    })

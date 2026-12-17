"""Nest parsed sections into a tree, give them stable ids, summaries and hashes.

Section ids:
- numbered heading "2.1"  → "s2.1"  (stable across rebuilds while numbering stays)
- unnumbered heading      → slug of its title, e.g. "definitions"; "-2", "-3" on clashes
Duplicate section NUMBERS are refused: a citation must identify one section.

Summaries are deterministic: the first sentence of the section text, at most 200
characters (summary_method "first_sentence"). They help the scout choose branches;
they are not model-written.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .document_parser.model import DocumentError, RawSection
from .hashing import canonical_text, section_hash

SUMMARY_CHARS = 200
SENTENCE_END = re.compile(r"(?<=[.!?])\s")


@dataclass
class Section:
    id: str
    title: str
    level: int
    text: str
    hash: str
    path: list[str]
    number: str | None = None
    page_start: int | None = None
    page_end: int | None = None
    parent_id: str | None = None
    child_ids: list[str] = field(default_factory=list)

    @property
    def summary(self) -> str:
        return make_summary(self.text)


def make_summary(text: str) -> str:
    flat = " ".join(canonical_text(text).split())
    if not flat:
        return "(Heading only; see its subsections.)"
    first = SENTENCE_END.split(flat, maxsplit=1)[0]
    return first if len(first) <= SUMMARY_CHARS else first[: SUMMARY_CHARS - 1].rstrip() + "…"


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return (slug or "section")[:48]


def assign_ids(raw_sections: list[RawSection]) -> list[str]:
    ids, seen_numbers, used = [], set(), set()
    for raw in raw_sections:
        if raw.number:
            if raw.number in seen_numbers:
                raise DocumentError(f"Section number {raw.number} appears twice ('{raw.title}'). "
                                    "Each section number must be unique.")
            seen_numbers.add(raw.number)
            candidate = f"s{raw.number}"
        else:
            candidate = slugify(raw.title)
        unique, suffix = candidate, 2
        while unique in used:
            unique, suffix = f"{candidate}-{suffix}", suffix + 1
        used.add(unique)
        ids.append(unique)
    return ids


def build_sections(raw_sections: list[RawSection]) -> list[Section]:
    """Return sections in document order with parent/child links filled in."""
    if not raw_sections:
        raise DocumentError("The document produced no sections.")
    sections: list[Section] = []
    stack: list[Section] = []  # open ancestors, shallowest first
    for raw, section_id in zip(raw_sections, assign_ids(raw_sections)):
        while stack and stack[-1].level >= raw.level:
            stack.pop()
        parent = stack[-1] if stack else None
        section = Section(
            id=section_id, title=raw.title, level=raw.level, number=raw.number,
            text=canonical_text(raw.text), hash=section_hash(raw.text),
            path=(parent.path if parent else []) + [raw.title],
            page_start=raw.page_start, page_end=raw.page_end,
            parent_id=parent.id if parent else None,
        )
        if parent:
            parent.child_ids.append(section.id)
        sections.append(section)
        stack.append(section)
    # A parent's page range covers its children.
    by_id = {s.id: s for s in sections}
    for section in reversed(sections):
        if section.parent_id and section.page_end is not None:
            parent = by_id[section.parent_id]
            parent.page_end = max(parent.page_end or section.page_end, section.page_end)
    return sections


def tree_node(section: Section, by_id: dict[str, Section]) -> dict:
    return {
        "id": section.id,
        "number": section.number,
        "title": section.title,
        "level": section.level,
        "summary": section.summary,
        "pages": None if section.page_start is None else [section.page_start, section.page_end],
        "hash": section.hash,
        "chars": len(section.text),
        "children": [tree_node(by_id[child], by_id) for child in section.child_ids],
    }


def build_tree(sections: list[Section]) -> list[dict]:
    by_id = {s.id: s for s in sections}
    return [tree_node(s, by_id) for s in sections if s.parent_id is None]

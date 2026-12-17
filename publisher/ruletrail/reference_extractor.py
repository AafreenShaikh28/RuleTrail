"""Find cross-references in section text and resolve what can be resolved.

Every reference gets:
  kind:   "internal" (this rulebook) | "external" (a rulebook named in the config)
          | "external_unknown" (names another code we do not know)
  status: "resolved"   target section exists (internal, or external with its bundle given)
          "declared"   external rulebook is known, its section was not checked at build time
          "unresolved" target cannot be identified or does not exist; kept, never guessed
  method: "pattern"    (LLM-assisted resolution is not implemented; see README)

Patterns (case-insensitive keywords, numbers like 4 or 4.2.1):
  external:  "<alias>, Section 4.2"  |  "Section 4.2 of (the) <alias>"
  internal:  "Section 4.2" | "Sections 4.2 and 5.1" | "§ 4.2" | "§§ 4.2, 4.3"
  unknown:   "Section 3 of the <Capitalized ... Code|Act|Rules|Ordinance|Regulation(s)>"
"""
from __future__ import annotations

import re
from dataclasses import dataclass

NUMBER = r"\d+(?:\.\d+){0,5}"
NUMBER_LIST = rf"{NUMBER}(?:\s*(?:,|and|or)\s*{NUMBER})*"
SECTION_WORD = r"(?i:sections?|§§?)"  # case-insensitive keyword only
UNKNOWN_CODE = r"(?:the\s+)?[A-Z][A-Za-z'\- ]{1,60}?(?:Code|Act|Rules|Ordinance|Regulations?)"


@dataclass
class ExternalRulebook:
    publisher_id: str
    aliases: list[str]
    section_ids: set[str] | None = None  # known when the peer bundle is available at build time


def numbers_in(text: str) -> list[str]:
    return re.findall(NUMBER, text)


def extract_references(sections, external_rulebooks: list[ExternalRulebook]) -> list[dict]:
    """sections: objects with .id and .text. Returns reference records in document order."""
    known_ids = {s.id for s in sections}
    refs: list[dict] = []

    # Aliases are matched with any whitespace between words: PDF text often wraps a
    # name across lines ("Alder County Food\nCode"). Lookups use the space-collapsed form.
    alias_to_book = {" ".join(alias.lower().split()): book for book in external_rulebooks for alias in book.aliases}
    alias_pattern = "|".join(sorted((r"\s+".join(map(re.escape, a.split())) for a in alias_to_book), key=len, reverse=True))

    for section in sections:
        taken: list[tuple[int, int]] = []

        def overlaps(start, end):
            return any(start < t_end and t_start < end for t_start, t_end in taken)

        def add(kind, match, publisher, number, status, reason=None):
            target = f"s{number}"
            if kind == "internal" and target == section.id:
                return  # a section mentioning its own number is not a cross-reference
            refs.append({
                "id": f"r{len(refs) + 1}", "from": section.id, "text": match.group(0),
                "kind": kind, "target_publisher": publisher, "target_section": target,
                "status": status, "reason": reason, "method": "pattern",
            })

        if alias_pattern:
            external_patterns = [
                re.compile(rf"(?P<alias>{alias_pattern}),?\s+{SECTION_WORD}\s*(?P<nums>{NUMBER_LIST})", re.I),
                re.compile(rf"{SECTION_WORD}\s*(?P<nums>{NUMBER_LIST})\s+of\s+(?:the\s+)?(?P<alias>{alias_pattern})", re.I),
            ]
            for pattern in external_patterns:
                for match in pattern.finditer(section.text):
                    if overlaps(*match.span()):
                        continue
                    taken.append(match.span())
                    book = alias_to_book[" ".join(match.group("alias").lower().split())]
                    for number in numbers_in(match.group("nums")):
                        if book.section_ids is None:
                            add("external", match, book.publisher_id, number, "declared")
                        elif f"s{number}" in book.section_ids:
                            add("external", match, book.publisher_id, number, "resolved")
                        else:
                            add("external", match, book.publisher_id, number, "unresolved", "target_not_found")

        unknown = re.compile(rf"{SECTION_WORD}\s*(?P<nums>{NUMBER_LIST})\s+of\s+{UNKNOWN_CODE}")
        for match in unknown.finditer(section.text):
            if overlaps(*match.span()):
                continue
            taken.append(match.span())
            for number in numbers_in(match.group("nums")):
                add("external_unknown", match, None, number, "unresolved", "unknown_rulebook")

        internal = re.compile(rf"{SECTION_WORD}\s*(?P<nums>{NUMBER_LIST})", re.I)
        for match in internal.finditer(section.text):
            if overlaps(*match.span()):
                continue
            taken.append(match.span())
            for number in numbers_in(match.group("nums")):
                exists = f"s{number}" in known_ids
                add("internal", match, None, number, "resolved" if exists else "unresolved",
                    None if exists else "target_not_found")

    # Order by (section order, position) is already document order per section.
    return refs

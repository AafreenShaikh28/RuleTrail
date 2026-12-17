"""The parser output shared by the Markdown and PDF parsers."""
from __future__ import annotations

import re
from dataclasses import dataclass

# "3", "3.2", "3.2.1" optionally after "Section" or "§", then the title.
HEADING_NUMBER = re.compile(r"^(?:section\s+|§\s*)?(\d+(?:\.\d+){0,5})\.?\s+(\S.*)$", re.IGNORECASE)


class DocumentError(ValueError):
    """The input document cannot be turned into a rulebook (empty, malformed, ...)."""


@dataclass
class RawSection:
    """One heading and the body text under it, before nesting.

    level: 1 for a top-level heading, 2 for its children, ...
    number: "3.2" when the heading is numbered, else None.
    text: body text only; child sections are separate RawSections.
    page_start / page_end: 1-based PDF pages, or None for Markdown.
    """
    title: str
    level: int
    text: str
    number: str | None = None
    page_start: int | None = None
    page_end: int | None = None


def split_number(heading: str) -> tuple[str | None, str]:
    """Split "3.2 Weekend markets" into ("3.2", "Weekend markets")."""
    match = HEADING_NUMBER.match(heading.strip())
    if match:
        return match.group(1), match.group(2).strip()
    return None, heading.strip()

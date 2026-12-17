"""Markdown → flat list of RawSection.

Rules:
- ATX headings (# .. ######) start sections. Setext headings are not supported.
- Lines inside fenced code blocks (``` or ~~~) are never headings.
- If the document has exactly one level-1 heading and it comes first, it is the
  document title, and level-2 headings become top-level sections.
- Text before the first section heading is kept as a "Preamble" section, so no
  published text is silently dropped.
"""
from __future__ import annotations

import re

from .model import DocumentError, RawSection, split_number

ATX = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
FENCE = re.compile(r"^\s*(```|~~~)")


def parse_markdown(source: str) -> tuple[str | None, list[RawSection]]:
    """Return (document title or None, sections in document order)."""
    if not source.strip():
        raise DocumentError("The Markdown document is empty.")

    headings = []  # (line index, level, text)
    in_fence = False
    lines = source.splitlines()
    for index, line in enumerate(lines):
        if FENCE.match(line):
            in_fence = not in_fence
            continue
        match = None if in_fence else ATX.match(line)
        if match and match.group(2):
            headings.append((index, len(match.group(1)), match.group(2)))

    if not headings:
        raise DocumentError("The Markdown document has no headings, so it has no sections.")

    title = None
    level_one = [h for h in headings if h[1] == 1]
    body_before_first = "\n".join(lines[: headings[0][0]]).strip()
    if len(level_one) == 1 and headings[0][1] == 1 and not body_before_first:
        title = headings[0][2].strip()
        title_line = headings[0][0]
        headings = headings[1:]
        lines_before = lines[title_line + 1 : headings[0][0]] if headings else lines[title_line + 1 :]
        body_before_first = "\n".join(lines_before).strip()
        if not headings:
            raise DocumentError("The Markdown document has a title but no section headings.")

    top = min(h[1] for h in headings)
    sections = []
    if body_before_first:
        sections.append(RawSection(title="Preamble", level=1, text=body_before_first))
    for position, (line_index, level, heading) in enumerate(headings):
        end = headings[position + 1][0] if position + 1 < len(headings) else len(lines)
        number, clean_title = split_number(heading)
        sections.append(RawSection(
            title=clean_title,
            number=number,
            level=level - top + 1,
            text="\n".join(lines[line_index + 1 : end]).strip("\n"),
        ))
    return title, sections

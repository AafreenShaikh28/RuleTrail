"""PDF → flat list of RawSection, preserving page numbers.

Approach (deterministic, no model):
1. Extract text page by page with pypdf.
2. Drop running headers/footers: lines repeated on most pages, and "Page N (of M)".
3. A line is a heading candidate when it starts with a section number
   ("3", "3.2", "Section 3.2", "§ 3.2") followed by a short title that does not
   end like a sentence.
4. Outline continuity: a candidate is accepted only if its number can follow the
   previous accepted heading (first child "x.1", or the next sibling at some
   level). This rejects most numbered list items inside body text.

Limits: scanned PDFs (no text layer) and documents without numbered headings
are refused with a clear error. Use Markdown input or the PageIndex adapter.
"""
from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from .model import HEADING_NUMBER, DocumentError, RawSection

PAGE_LABEL = re.compile(r"^(page\s+)?\d+(\s*(of|/)\s*\d+)?$", re.IGNORECASE)
MAX_TITLE_CHARS = 100


def read_pdf_pages(path: Path) -> tuple[list[str], str | None]:
    """Return (text of each page, index 0 = page 1; the metadata title or None)."""
    try:
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            raise DocumentError(f"{path.name} is encrypted; RuleTrail cannot read it.")
        title = (reader.metadata.title if reader.metadata else None) or None
        return [page.extract_text() or "" for page in reader.pages], (title.strip() or None) if title else None
    except PdfReadError as error:
        raise DocumentError(f"{path.name} is not a readable PDF: {error}") from error


def take_title_lines(lines: list[str], metadata_title: str | None) -> tuple[str | None, int]:
    """Return (title, number of leading lines it used).

    A long title can wrap over several lines. When the PDF metadata names the title,
    consume leading lines while together they still spell a prefix of it. Otherwise
    the first line is the title.
    """
    if not lines:
        return None, 0
    if metadata_title:
        target = " ".join(metadata_title.split())
        used, joined = 0, ""
        for line in lines:
            candidate = (joined + " " + line).strip()
            if not target.startswith(candidate):
                break
            joined, used = candidate, used + 1
        if joined == target:
            return target, used
    return lines[0], 1


def remove_running_lines(pages: list[list[str]]) -> list[list[str]]:
    """Drop page-number lines and running headers/footers.

    A running line appears on at least 2 pages and on at least 60% of pages, so in a
    2-page document it must be on both. A 1-page document has no running lines.
    """
    repeated = set()
    if len(pages) >= 2:
        counts = Counter(line for page in pages for line in set(page))
        repeated = {line for line, count in counts.items() if count >= max(2, 0.6 * len(pages))}
    return [[line for line in page if line not in repeated and not PAGE_LABEL.match(line)] for page in pages]


def parse_number(text: str) -> list[int]:
    return [int(part) for part in text.split(".")]


def can_follow(previous: list[int] | None, candidate: list[int]) -> bool:
    """True when `candidate` is a legal next heading number after `previous`."""
    if previous is None:
        return True
    if candidate == previous + [1]:
        return True
    for depth in range(len(previous)):
        if candidate == previous[:depth] + [previous[depth] + 1]:
            return True
    return False


def heading_candidate(line: str) -> tuple[str, str] | None:
    match = HEADING_NUMBER.match(line)
    if not match:
        return None
    number, title = match.group(1), match.group(2).strip()
    if len(title) > MAX_TITLE_CHARS or title[-1] in ".;,:" or not title[0].isupper():
        return None
    return number, title


def parse_pdf(path: Path) -> tuple[str | None, list[RawSection]]:
    """Return (document title or None, sections in document order)."""
    page_texts, metadata_title = read_pdf_pages(path)
    pages = [[line.strip() for line in text.splitlines() if line.strip()] for text in page_texts]
    # Check after removing page labels: a page whose only text is "Page 1 of 1" is empty.
    pages = remove_running_lines(pages)
    if not any(pages):
        raise DocumentError(f"{path.name} has no extractable text (scanned PDFs need OCR first).")

    title = None
    preamble: list[str] = []
    # Lines before the first heading: the title first, then any preamble.
    if pages and pages[0] and not heading_candidate(pages[0][0]):
        title, used = take_title_lines(pages[0], metadata_title)
        pages[0] = pages[0][used:]
    sections: list[RawSection] = []
    body: list[str] = []
    previous: list[int] | None = None

    def close_current(page_number: int) -> None:
        if sections:
            sections[-1].text = "\n".join(body).strip()
            sections[-1].page_end = max(sections[-1].page_start, page_number)

    last_body_page = 1
    for page_number, lines in enumerate(pages, start=1):
        for line in lines:
            candidate = heading_candidate(line)
            if candidate and can_follow(previous, parse_number(candidate[0])):
                close_current(last_body_page)
                number, heading_title = candidate
                sections.append(RawSection(title=heading_title, number=number, level=number.count(".") + 1,
                                           text="", page_start=page_number, page_end=page_number))
                previous = parse_number(number)
                body = []
                last_body_page = page_number
            elif sections:
                body.append(line)
                last_body_page = page_number
            else:
                preamble.append(line)
    close_current(last_body_page)

    if not sections:
        raise DocumentError(
            f"No numbered headings found in {path.name}. The PDF parser needs headings such as "
            "'1 Scope' or 'Section 2.1 Markets'. Convert the document to Markdown, or use "
            "--tree-builder pageindex.")
    if preamble:
        sections.insert(0, RawSection(title="Preamble", level=1, text="\n".join(preamble), page_start=1, page_end=1))
    return title, sections

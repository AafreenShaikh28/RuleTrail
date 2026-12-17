import pytest

from ruletrail.document_parser.markdown_parser import parse_markdown
from ruletrail.document_parser.model import DocumentError, split_number


def test_title_and_nested_numbered_sections():
    title, sections = parse_markdown(
        "# Cottage Food Rules\n\n## 1 Scope\nApplies to homes.\n\n## 2 Sales\nSee 2.1.\n### 2.1 Markets\nAllowed.\n"
    )
    assert title == "Cottage Food Rules"
    assert [(s.number, s.title, s.level) for s in sections] == [
        ("1", "Scope", 1), ("2", "Sales", 1), ("2.1", "Markets", 2)]
    assert sections[0].text == "Applies to homes."
    assert sections[2].text == "Allowed."


def test_headings_inside_code_fences_are_text():
    _, sections = parse_markdown("## A\n```\n# not a heading\n```\n## B\nx\n")
    assert [s.title for s in sections] == ["A", "B"]
    assert "# not a heading" in sections[0].text


def test_text_before_first_heading_is_kept_as_preamble():
    _, sections = parse_markdown("Intro text.\n\n## A\nbody\n")
    assert sections[0].title == "Preamble" and sections[0].text == "Intro text."


def test_empty_document_is_refused():
    with pytest.raises(DocumentError):
        parse_markdown("   \n")


def test_document_without_headings_is_refused():
    with pytest.raises(DocumentError):
        parse_markdown("Just a paragraph.")


@pytest.mark.parametrize("heading,expected", [
    ("3.2 Weekend markets", ("3.2", "Weekend markets")),
    ("Section 4 Permits", ("4", "Permits")),
    ("§ 5.1. Fees", ("5.1", "Fees")),
    ("Definitions", (None, "Definitions")),
])
def test_split_number(heading, expected):
    assert split_number(heading) == expected

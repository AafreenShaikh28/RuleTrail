import pytest

from pdf_helpers import write_pdf
from ruletrail.document_parser.model import DocumentError
from ruletrail.document_parser.pdf_parser import can_follow, parse_pdf


def test_sections_pages_and_running_lines(tmp_path):
    pdf = write_pdf(tmp_path / "rules.pdf", [
        ["Cascadia Cottage Food Rules", "1 Scope", "These rules apply to home kitchens."],
        ["2 Sales", "Sales are limited by Section 2.1.", "2.1 Weekend markets", "Market sales are allowed."],
        ["with a registration card.", "3 Labels", "Labels must state the address."],
    ], header="CASCADIA (SYNTHETIC) - NOT REAL LAW")
    title, sections = parse_pdf(pdf)
    assert title == "Cascadia Cottage Food Rules"
    assert [(s.number, s.level, s.page_start, s.page_end) for s in sections] == [
        ("1", 1, 1, 1), ("2", 1, 2, 2), ("2.1", 2, 2, 3), ("3", 1, 3, 3)]
    assert sections[2].text == "Market sales are allowed.\nwith a registration card."
    # Running header and page labels are not section text.
    assert all("SYNTHETIC" not in s.text and "Page" not in s.text for s in sections)


def test_numbered_list_items_are_not_headings(tmp_path):
    pdf = write_pdf(tmp_path / "list.pdf", [[
        "1 Applications", "An applicant must:", "1. Fill in the form.", "2 Copies of ID are required",
        "7 Bakers may apply twice", "2 Fees", "The fee is $25.",
    ]])
    _, sections = parse_pdf(pdf)
    # "1. Fill in the form." ends with a period, so it is not a candidate.
    # "2 Copies of ID are required" looks like a heading and can follow "1": a known
    # limitation of heading detection (documented in the CLI README).
    # After that, "7 ..." and "2 Fees" cannot follow "2", so both stay body text.
    numbers = [s.number for s in sections]
    assert numbers == ["1", "2"]
    assert "7 Bakers may apply twice" in sections[1].text


def test_pdf_without_numbered_headings_is_refused(tmp_path):
    pdf = write_pdf(tmp_path / "plain.pdf", [["Just some text.", "More text."]])
    with pytest.raises(DocumentError, match="No numbered headings"):
        parse_pdf(pdf)


def test_not_a_pdf_is_refused(tmp_path):
    bad = tmp_path / "bad.pdf"
    bad.write_text("this is not a pdf")
    with pytest.raises(DocumentError):
        parse_pdf(bad)


def test_empty_pdf_is_refused(tmp_path):
    pdf = write_pdf(tmp_path / "empty.pdf", [[]])
    with pytest.raises(DocumentError, match="no extractable text"):
        parse_pdf(pdf)


@pytest.mark.parametrize("prev,cand,ok", [
    (None, [4], True), ([1], [1, 1], True), ([1], [2], True), ([1, 2], [1, 3], True),
    ([1, 2], [2], True), ([1, 2], [1, 2, 1], True), ([1], [3], False), ([2, 1], [1, 1], False),
])
def test_can_follow(prev, cand, ok):
    assert can_follow(prev, cand) is ok


def test_running_header_removed_from_two_page_document(tmp_path):
    """Regression: a 2-page document's running header became the document title."""
    pdf = write_pdf(tmp_path / "two.pdf", [["Two Page Rules", "1 Scope", "Applies."], ["2 Sales", "Allowed."]],
                    header="NOT REAL LAW")
    title, sections = parse_pdf(pdf)
    assert title == "Two Page Rules"
    assert all("NOT REAL LAW" not in s.text for s in sections)

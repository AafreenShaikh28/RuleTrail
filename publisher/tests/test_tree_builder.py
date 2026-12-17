import pytest

from ruletrail.document_parser.model import DocumentError, RawSection
from ruletrail.hashing import section_hash
from ruletrail.tree_builder import build_sections, build_tree, make_summary


def raw(number, title, level, text="Body.", pages=(None, None)):
    return RawSection(title=title, level=level, text=text, number=number, page_start=pages[0], page_end=pages[1])


def test_nesting_ids_paths_and_hashes():
    sections = build_sections([raw("1", "Scope", 1), raw("2", "Sales", 2 - 1), raw("2.1", "Markets", 2, "Allowed. More."),
                                raw("2.1.1", "Fees", 3), raw(None, "Definitions", 1)])
    by_id = {s.id: s for s in sections}
    assert list(by_id) == ["s1", "s2", "s2.1", "s2.1.1", "definitions"]
    assert by_id["s2"].child_ids == ["s2.1"]
    assert by_id["s2.1.1"].path == ["Sales", "Markets", "Fees"]
    assert by_id["s2.1"].hash == section_hash("Allowed. More.")
    tree = build_tree(sections)
    assert [n["id"] for n in tree] == ["s1", "s2", "definitions"]
    assert tree[1]["children"][0]["children"][0]["id"] == "s2.1.1"


def test_duplicate_numbers_are_refused():
    with pytest.raises(DocumentError, match="2.1 appears twice"):
        build_sections([raw("2.1", "A", 1), raw("2.1", "B", 1)])


def test_unnumbered_title_clash_gets_suffix():
    ids = [s.id for s in build_sections([raw(None, "Notes", 1), raw(None, "Notes", 1)])]
    assert ids == ["notes", "notes-2"]


def test_level_jump_attaches_to_nearest_ancestor():
    sections = build_sections([raw("1", "A", 1), raw(None, "Deep", 3)])
    assert sections[1].parent_id == "s1"


def test_parent_page_range_covers_children():
    sections = build_sections([raw("1", "A", 1, pages=(1, 1)), raw("1.1", "B", 2, pages=(2, 4))])
    assert (sections[0].page_start, sections[0].page_end) == (1, 4)


def test_summary_is_first_sentence_and_bounded():
    assert make_summary("First one. Second one.") == "First one."
    assert len(make_summary("x" * 500)) == 200
    assert make_summary("") == "(Heading only; see its subsections.)"

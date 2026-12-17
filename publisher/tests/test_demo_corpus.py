"""The PDF path must recover the same sections and text as the Markdown it was rendered from."""
import importlib.util
from pathlib import Path

import pytest

from ruletrail.document_parser.markdown_parser import parse_markdown
from ruletrail.document_parser.pdf_parser import parse_pdf
from ruletrail.tree_builder import build_sections

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location("render_demo_pdf", ROOT / "scripts/render_demo_pdf.py")
render_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(render_module)


@pytest.mark.parametrize("name", ["state", "county", "city"])
def test_pdf_matches_markdown(name, tmp_path):
    markdown = ROOT / "publishers" / name / "source.md"
    pdf = tmp_path / "source.pdf"
    render_module.render(str(markdown), str(pdf))
    md_sections = build_sections(parse_markdown(markdown.read_text("utf-8"))[1])
    pdf_sections = build_sections(parse_pdf(pdf)[1])
    assert [s.id for s in pdf_sections] == [s.id for s in md_sections]
    for md, from_pdf in zip(md_sections, pdf_sections):
        # Line wrapping differs; words must not.
        assert " ".join(from_pdf.text.split()) == " ".join(md.text.split()), md.id
        assert from_pdf.page_start is not None

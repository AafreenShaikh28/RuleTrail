"""Render a demo rulebook's Markdown to PDF (reportlab), so the CLI's PDF path is exercised.

Usage: python scripts/render_demo_pdf.py publishers/state/source.md publishers/state/source.pdf
Only the Markdown the demo corpus uses is supported: '#' title, '##'/'###' headings, paragraphs.
"""
import sys
from html import escape

from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

RUNNING_HEADER = "SYNTHETIC DEMONSTRATION DOCUMENT - FICTIONAL JURISDICTION - NOT REAL LAW"


def decorate(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.drawString(72, 760, RUNNING_HEADER)
    canvas.drawRightString(540, 40, f"Page {doc.page}")
    canvas.restoreState()


def render(markdown_path, pdf_path):
    styles = getSampleStyleSheet()
    story = []
    for block in open(markdown_path, encoding="utf-8").read().split("\n\n"):
        block = block.strip()
        if not block:
            continue
        for line in block.split("\n"):
            if line.startswith("# "):
                story += [Paragraph(escape(line[2:]), styles["Title"])]
            elif line.startswith("## "):
                story += [Spacer(1, 6), Paragraph(escape(line[3:]), styles["Heading2"])]
            elif line.startswith("### "):
                story += [Paragraph(escape(line[4:]), styles["Heading3"])]
            else:
                story += [Paragraph(escape(line), styles["BodyText"])]
    SimpleDocTemplate(pdf_path, pagesize=LETTER, title=open(markdown_path).readline()[2:].strip(),
                      author="RuleTrail demo corpus (synthetic)").build(story, onFirstPage=decorate, onLaterPages=decorate)


if __name__ == "__main__":
    render(sys.argv[1], sys.argv[2])

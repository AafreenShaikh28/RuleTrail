"""Build small real PDFs for tests with reportlab (no mocked PDF parsing)."""
from reportlab.lib.pagesizes import LETTER
from reportlab.pdfgen import canvas


def write_pdf(path, pages, header=None):
    """pages: list of pages, each a list of text lines. header: optional running line."""
    pdf = canvas.Canvas(str(path), pagesize=LETTER)
    for number, lines in enumerate(pages, start=1):
        y = 740
        if header:
            pdf.drawString(72, 760, header)
        for line in lines:
            pdf.drawString(72, y, line)
            y -= 16
        pdf.drawString(300, 40, f"Page {number} of {len(pages)}")
        pdf.showPage()
    pdf.save()
    return path

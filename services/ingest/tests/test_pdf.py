"""The pdfium reader on a PDF made here: spans with fonts and positions,
image coverage, and the PyMuPDF-shaped shim the Kruti converter reads."""
import ctypes

import pypdfium2 as pdfium
import pypdfium2.raw as c

from forge_ingest import convert, pdf, triage


def _make_pdf(tmp_path, words):
    doc = pdfium.PdfDocument.new()
    page = doc.new_page(595, 842)
    for text, font, x, y in words:
        obj = c.FPDFPageObj_NewTextObj(doc.raw, font.encode(), ctypes.c_float(12))
        buf = (text + "\0").encode("utf-16-le")
        c.FPDFText_SetText(obj, ctypes.cast(ctypes.create_string_buffer(buf), ctypes.POINTER(c.FPDF_WCHAR)))
        c.FPDFPageObj_Transform(obj, 1, 0, 0, 1, x, y)
        c.FPDFPage_InsertObject(page.raw, obj)
    c.FPDFPage_GenerateContent(page.raw)
    out = tmp_path / "t.pdf"
    doc.save(str(out))
    return str(out)


def test_spans_fonts_and_lines(tmp_path):
    path = _make_pdf(tmp_path, [("Front", "Helvetica", 72, 700), ("setback", "Helvetica", 110, 700),
                                ("3 m", "Times-Roman", 72, 680)])
    doc = pdf.open_pdf(path)
    p = pdf.read_page(doc, 0)
    assert [s.text for s in p.spans] and all(s.font for s in p.spans)
    assert {s.font for s in p.spans} >= {"Helvetica", "Times-Roman"}
    lines = pdf.lines_of(p.spans)
    assert [[s.text.strip() for s in l] for l in lines] == [["Front", "setback"], ["3 m"]]
    assert "Front setback" in pdf.ShimPage(p.spans).get_text()
    assert p.image_coverage == 0.0
    doc.close()


def test_kruti_spans_convert_through_the_shim(tmp_path):
    # A font named like Kruti Dev routes the page to CONVERT; the converter
    # then reads spans through the shim. (Helvetica draws it; the name is what counts.)
    path = _make_pdf(tmp_path, [("600 rd 7-5 lsV cSd", "Helvetica", 72, 700)])
    doc = pdf.open_pdf(path)
    p = pdf.read_page(doc, 0)
    font = p.spans[0].font
    text = convert.page_text(p, {font})
    assert "तक" in text and "7.5" in text and "सेट" in text
    assert convert.text_in_box(p, {font}, (0, 0, 595, 842)).startswith("600 तक")
    doc.close()


def test_union_area():
    assert pdf._union_area([(0, 0, 10, 10), (5, 5, 15, 15)]) == 175
    assert triage.decide(triage.PageMetrics(0, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, ()))[0] == triage.OCR


def test_glyph_per_object_runs_merge_into_words(tmp_path):
    words = []
    x = 72.0
    for word in ("dk", "ds", "vkSj", "rd", "gS", "dh", "esa", "ls", "dks", "rFkk", "}kjk", "vuqlkj"):
        for ch in word:
            words.append((ch, "Helvetica", x, 700))
            x += 6.0
        x += 8.0
    path = _make_pdf(tmp_path, words * 1)
    doc = pdf.open_pdf(path)
    p = pdf.read_page(doc, 0)
    shim = pdf.ShimPage(p.spans).get_text("dict")
    texts = [sp["text"] for b in shim["blocks"] for l in b["lines"] for sp in l["spans"]]
    assert len(texts) == 1 and texts[0].split()[:3] == ["dk", "ds", "vkSj"]
    doc.close()


def test_vowel_signs_drawn_above_stay_on_their_line(tmp_path):
    # "lsV cSd" (सेट बैक) with the e-signs drawn as their own raised glyphs,
    # then a second line lower down starting at the left margin.
    objs = [("l", "Helvetica", 72, 700), ("s", "Helvetica", 74, 705), ("V", "Helvetica", 80, 700),
            ("c", "Helvetica", 100, 700), ("S", "Helvetica", 104, 705), ("d", "Helvetica", 108, 700),
            ("rd", "Helvetica", 72, 680)]
    path = _make_pdf(tmp_path, objs)
    doc = pdf.open_pdf(path)
    p = pdf.read_page(doc, 0)
    lines = pdf.lines_of(p.spans)
    assert len(lines) == 2
    text = convert.page_text(p, {p.spans[0].font})
    assert text.split("\n")[0].strip() == "सेट बैक" and text.split("\n")[1].strip() == "तक"
    doc.close()

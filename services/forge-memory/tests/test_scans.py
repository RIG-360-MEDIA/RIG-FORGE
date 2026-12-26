"""A scanned page gets the same table treatment as a typed one. Needs the scan reader and the layout reader."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

pytest.importorskip("docling")
pytest.importorskip("PIL")
if not os.environ.get("FORGE_TESSERACT"):
    pytest.skip("no scan reader is set", allow_module_level=True)

from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from forge_memory.read.cut import cut  # noqa: E402
from forge_memory.read.paper import read_pdf  # noqa: E402

ROWS = [["Plot area", "Front (m)", "Rear (m)"], ["100 to 200", "2.5", "1.5"], ["200 to 300", "3.0", "2.0"], ["300 to 500", "4.5", "3.0"]]


def _font(size: int) -> ImageFont.ImageFont:
    for name in ("DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def _picture() -> Image.Image:
    """A page picture (A4 at 200 dots per inch) with a rule and a drawn table, and no text behind it."""
    page = Image.new("L", (1654, 2339), 255)
    draw, font = ImageDraw.Draw(page), _font(30)
    draw.text((150, 160), "24. Open spaces around a building", fill=0, font=font)
    draw.text((150, 230), "Every building shall leave the open spaces given in the table below.", fill=0, font=font)
    x, y, width, height = 150, 330, 420, 80
    for r, row in enumerate(ROWS):
        for c, words in enumerate(row):
            draw.rectangle((x + c * width, y + r * height, x + (c + 1) * width, y + (r + 1) * height), outline=0, width=3)
            draw.text((x + c * width + 20, y + r * height + 20), words, fill=0, font=font)
    draw.text((150, 760), "25. The owner shall keep these spaces free at all times.", fill=0, font=font)
    return page


@pytest.fixture(scope="module")
def scanned(tmp_path_factory) -> Path:
    page = _picture()
    file = tmp_path_factory.mktemp("scan") / "scan.pdf"
    blank = Image.new("L", (1654, 2339), 255)
    blank.save(file, "PDF", resolution=200, save_all=True, append_images=[page])  # an empty page first, so page numbers must be put back
    return file


@pytest.fixture(scope="module")
def paper(scanned):
    return read_pdf(scanned, threads=4, scan_languages="eng")


def test_the_page_is_marked_as_read_from_a_scan(paper):
    assert paper.pages[1].how == "scan_read" and paper.pages[1].score > 0.7


def test_the_table_of_a_scan_keeps_its_cells(paper):
    tables = [p for p in cut(paper.blocks) if p.table]
    assert len(tables) == 1
    body = tables[0].table.body
    assert len(body) == 3 and all(len(row) == 3 for row in body)
    for got, true in zip((c for row in body for c in row), (c for row in ROWS[1:] for c in row), strict=True):
        assert got == true or (got.endswith("(unclear)") and true in got), "a wrong number must never pass as a sure one"
    assert sum("unclear" in c for row in body for c in row) <= 2


def test_the_page_text_holds_the_table_too(paper):
    assert "300 to 500" in paper.pages[1].text


def test_a_box_from_a_scan_lies_where_the_words_are_on_the_real_page(paper):
    """The page picture is 595 by 842 points; the table starts about 14 % down and ends before the middle."""
    page, box = next(p for p in cut(paper.blocks) if p.table).spots[0]
    assert page == 2
    left, low, right, high = min(box[0], box[2]), min(box[1], box[3]), max(box[0], box[2]), max(box[1], box[3])
    assert 30 < left < 90 and 480 < right < 540
    assert 590 < low < 640 and 700 < high < 750


def test_the_clauses_before_and_after_the_table_are_found(paper):
    assert {"24", "25"} <= {p.clause_key for p in cut(paper.blocks)}


@pytest.mark.parametrize("turn", [90, 180, 270])
def test_a_page_scanned_on_its_side_or_head_is_read_and_its_boxes_fit_the_real_page(tmp_path, turn):
    lying = _picture().rotate(-turn, expand=True)
    file = tmp_path / "lying.pdf"
    lying.save(file, "PDF", resolution=200)
    paper = read_pdf(file, threads=4, scan_languages="eng")
    assert "300 to 500" in paper.pages[0].text and "open spaces" in paper.pages[0].text
    _, box = next(p for p in cut(paper.blocks) if p.table).spots[0]
    wide, high = lying.width * 72 / 200, lying.height * 72 / 200
    # the table on the upright page, as shares from the left and from the top
    left, top, right, bottom = 150 / 1654, 330 / 2339, 1410 / 1654, 650 / 2339
    left, top, right, bottom = {180: (1 - right, 1 - bottom, 1 - left, 1 - top), 90: (1 - bottom, left, 1 - top, right), 270: (top, 1 - right, bottom, 1 - left)}[turn]
    want = (left * wide, (1 - bottom) * high, right * wide, (1 - top) * high)
    got = (min(box[0], box[2]), min(box[1], box[3]), max(box[0], box[2]), max(box[1], box[3]))
    assert all(abs(a - b) < 25 for a, b in zip(got, want, strict=True)), (got, want)


def _typed_with_picture(file: Path, lines: list[str], picture: Image.Image | None, share: float) -> None:
    import ctypes

    import pypdfium2 as pdfium
    import pypdfium2.raw as raw

    doc = pdfium.PdfDocument.new()
    page = doc.new_page(595, 842)
    if picture is not None:
        image = pdfium.PdfImage.new(doc)
        image.set_bitmap(pdfium.PdfBitmap.from_pil(picture))
        image.set_matrix(pdfium.PdfMatrix().scale(595 * share, 842 * share).translate(20, 20))
        page.insert_obj(image)
    for n, line in enumerate(lines):
        words = raw.FPDFPageObj_NewTextObj(doc, b"Helvetica", 10.0)
        coded = line.encode("utf-16-le") + b"\x00\x00"
        raw.FPDFText_SetText(words, ctypes.cast(coded, ctypes.POINTER(ctypes.c_ushort)))
        raw.FPDFPageObj_Transform(words, 1, 0, 0, 1, 40, 820 - 12 * n)
        raw.FPDFPage_InsertObject(page, words)
    page.gen_content()
    doc.save(str(file))
    doc.close()


def test_a_typed_heading_around_a_photographed_page_does_not_hide_the_page(tmp_path):
    file = tmp_path / "around.pdf"
    _typed_with_picture(file, ["Sample Building Rules 2026", "Page 68 of 72"], _picture(), 0.9)
    paper = read_pdf(file, threads=4, scan_languages="eng")
    assert paper.pages[0].how == "scan_read" and "300 to 500" in paper.pages[0].text


def test_typed_words_stay_exact_when_the_picture_says_nothing_more(tmp_path):
    file = tmp_path / "photo.pdf"
    lines = ["12. The front open space shall be 3.25 metres in every plot of more than 1234 square metres.",
             "13. The rear open space shall be 1.75 metres."]
    _typed_with_picture(file, lines, Image.linear_gradient("L").resize((400, 560)), 0.6)
    paper = read_pdf(file, threads=4, scan_languages="eng")
    assert paper.pages[0].how == "text" and "1234" in paper.pages[0].text and "unclear" not in paper.pages[0].text
    assert any("large picture" in problem for problem in paper.problems)


def _drawn_page(path: Path) -> Path:
    """A blank page, and a page whose words are only drawn shapes: no text in the file, and no picture either."""
    marks = "".join(f"{60 + 9 * n} {700 - 20 * row} 5 9 re f\n" for row in range(20) for n in range(45))
    parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>",
             "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R >>", f"<< /Length {len(marks)} >>\nstream\n{marks}endstream"]
    out, places = b"%PDF-1.4\n", []
    for n, part in enumerate(parts, 1):
        places.append(len(out))
        out += f"{n} 0 obj\n{part}\nendobj\n".encode()
    table = "".join(f"{place:010d} 00000 n \n" for place in places)
    path.write_bytes(out + f"xref\n0 {len(parts) + 1}\n0000000000 65535 f \n{table}trailer\n<< /Size {len(parts) + 1} /Root 1 0 R >>\nstartxref\n{len(out)}\n%%EOF\n".encode())
    return path


def test_a_page_of_drawn_shapes_goes_to_the_scan_reader_and_a_blank_one_does_not(tmp_path, monkeypatch):
    from forge_memory.read import paper as module
    asked = []
    monkeypatch.setattr(module, "read_scans", lambda doc, pages, *rest: asked.extend(pages) or {})
    got = module.read_pdf(_drawn_page(tmp_path / "drawn.pdf"), threads=1)
    assert asked == [1], "the second page has something on it, the first one has not"
    assert [page.how for page in got.pages] == ["text", "not_read"], "what could not be read is never told as typed text"

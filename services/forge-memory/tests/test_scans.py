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


@pytest.fixture(scope="module")
def scanned(tmp_path_factory) -> Path:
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

"""forge_ingest extract (bylaws source watcher): the first pages as text,
text layers kept, an image-only page sent to OCR, nothing written."""
import ctypes
import json
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as c

from forge_ingest import extract
from forge_ingest.config import Settings
from forge_ingest.ocr import OcrResult


def _pdf(tmp_path, pages):
    doc = pdfium.PdfDocument.new()
    for words in pages:
        page = doc.new_page(595, 842)
        for text, x, y in words:
            obj = c.FPDFPageObj_NewTextObj(doc.raw, b"Helvetica", ctypes.c_float(12))
            buf = (text + "\0").encode("utf-16-le")
            c.FPDFText_SetText(obj, ctypes.cast(ctypes.create_string_buffer(buf), ctypes.POINTER(c.FPDF_WCHAR)))
            c.FPDFPageObj_Transform(obj, 1, 0, 0, 1, x, y)
            c.FPDFPage_InsertObject(page.raw, obj)
        c.FPDFPage_GenerateContent(page.raw)
    out = tmp_path / "doc.pdf"
    doc.save(str(out))
    return str(out)


TITLE = [("Government of Uttarakhand", 72, 760), ("Housing Section-2", 72, 740),
         ("Notification No. 123/V-2/2026-55(Housing)/2016 dated 12 March 2026", 72, 720),
         ("In supersession of G.O. No. 45/V-2/2019 the Building Bye-laws are amended as follows", 72, 700),
         ("1. Short title. These may be called the Building Bye-laws (Amendment) 2026.", 72, 680),
         ("2. Clause 3.4 of the said bye-laws shall be substituted by the following.", 72, 660)]


def test_text_layer_pages_are_read_without_ocr(tmp_path):
    path = _pdf(tmp_path, [TITLE, TITLE[3:]])
    calls = []
    out = extract.first_pages(Settings(), path, pages=4, ocr_fn=lambda *a: calls.append(a) or OcrResult("x", 90, "plain", 0))
    assert out["pages"] == 2 and out["page_count"] == 2
    assert "Notification No. 123/V-2/2026" in out["text"] and "In supersession of" in out["text"]
    assert calls == []


def test_ocr_route_page_is_ocrd_empty_page_is_not_and_pages_are_capped(tmp_path, monkeypatch):
    path = _pdf(tmp_path, [TITLE, [], TITLE, TITLE])
    seen = []
    real = extract.triage_pages

    def scan_on_page_two(pages):
        fonts, routes, texts, rec = real(pages)
        assert routes[1] == "empty"  # a blank page is not sent to OCR...
        routes = {**routes, 1: "ocr"}  # ...a scanned one is (pretend page 2 is a scan)
        texts = {k: v for k, v in texts.items() if k != 1}
        return fonts, routes, texts, rec

    monkeypatch.setattr(extract, "triage_pages", scan_on_page_two)

    def fake_ocr(img, lang, cmd):
        seen.append(lang)
        return OcrResult("OCR TEXT OF A SCAN", 88.0, "plain", 0)

    out = extract.first_pages(replace(Settings(), ocr_lang="hin+eng"), path, pages=2, ocr_fn=fake_ocr)
    assert out["pages"] == 2 and out["page_count"] == 4
    assert "OCR TEXT OF A SCAN" in out["text"] and out["routes"]["2"] == "ocr"
    assert seen == ["hin+eng"]


def test_blank_page_is_not_ocrd(tmp_path):
    path = _pdf(tmp_path, [TITLE, []])
    calls = []
    out = extract.first_pages(Settings(), path, pages=2, ocr_fn=lambda *a: calls.append(a))
    assert calls == [] and out["routes"]["2"] == "empty"


def test_cli_prints_json_and_writes_nothing(tmp_path):
    path = _pdf(tmp_path, [TITLE])
    before = set(Path(tmp_path).iterdir())
    res = subprocess.run([sys.executable, "-m", "forge_ingest", "extract", "--file", path, "--pages", "1"],
                         capture_output=True, cwd=str(Path(__file__).resolve().parents[1]), check=True)
    data = json.loads(res.stdout.decode("utf-8"))
    assert data["pages"] == 1 and "Housing Section-2" in data["text"]
    assert set(Path(tmp_path).iterdir()) == before

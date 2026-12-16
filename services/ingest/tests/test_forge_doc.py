import json
import os

import fitz
import pytest

from forge_ingest.forge_doc import build, dots, pdfpage, quality as Q
from forge_ingest.forge_doc import kruti as KR
from forge_ingest.forge_doc.schema import anchors_outside, validate_document
from forge_ingest.forge_doc.sync_ocr_mirror import needed
from forge_ingest.forge_doc.tables import parse_table

DATA = os.path.join(os.path.dirname(__file__), "data", "forge_doc")


def _rec(cells, page=1, perr=None, raw=None, dpi=200):
    return {"pdf": "x.pdf", "page": page, "dpi": dpi, "cells": cells, "parse_error": perr, "raw": raw}


def _doc(pages, doc_id="d1"):
    return {"schema_version": "forge-doc/1", "doc_id": doc_id, "bbox_unit": "pt", "page_count": len(pages),
            "pages": pages}


# ---------- dots.ocr builder
def test_bbox_pixels_to_points_at_200dpi():
    assert dots.to_pt([200, 400, 400, 600], 200) == [72.0, 144.0, 144.0, 216.0]


def test_category_mapping_and_levels():
    cells = [{"bbox": [0, 0, 100, 50], "category": "Title", "text": "T"},
             {"bbox": [0, 60, 100, 90], "category": "Section-header", "text": "S"},
             {"bbox": [0, 100, 100, 150], "category": "Text", "text": "para"},
             {"bbox": [0, 160, 100, 190], "category": "List-item", "text": "(a) x"},
             {"bbox": [0, 200, 100, 220], "category": "Caption", "text": "Table 1"},
             {"bbox": [0, 230, 100, 240], "category": "Footnote", "text": "fn"},
             {"bbox": [0, 0, 5, 5], "category": "Page-header", "text": "hdr"},
             {"bbox": [0, 900, 5, 905], "category": "Page-footer", "text": "3"},
             {"bbox": [0, 300, 100, 400], "category": "Picture"}]
    p = dots.build_page("d1", _rec(cells), 595, 842)
    assert [b["type"] for b in p["blocks"]] == ["heading", "heading", "paragraph", "list_item", "caption",
                                                "footnote", "page_header", "page_footer", "figure"]
    assert [b["level"] for b in p["blocks"][:2]] == [1, 2]
    assert [b["reading_order"] for b in p["blocks"]] == list(range(9))
    assert p["reader"] == "ocr-dots" and not p["quality"]["needs_retry"]
    assert validate_document(_doc([p])) == []


def test_table_html_header_body_spans_and_br():
    t = parse_table("<table><thead><tr><td>Plot</td><td colspan=\"2\">Setback</td></tr></thead>"
                    "<tbody><tr><td rowspan=\"2\">A<br>B</td><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>")
    assert len(t["header_rows"]) == 1 and len(t["body_rows"]) == 2
    assert t["header_rows"][0][1]["colspan"] == 2 and t["body_rows"][0][0]["rowspan"] == 2
    assert t["body_rows"][0][0]["text"] == "A\nB" and t["n_cols"] == 3
    assert t["header_rows"][0][0]["bbox"] is None


def test_table_without_thead_is_all_body():
    t = parse_table("<table><tr><td>a</td><td>b</td></tr></table>")
    assert t["header_rows"] == [] and len(t["body_rows"]) == 1


def test_table_block_has_cells_and_plain_text():
    c = [{"bbox": [0, 0, 400, 200], "category": "Table",
          "text": "<table><thead><tr><td>H1</td><td>H2</td></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>"}]
    b = dots.build_page("d1", _rec(c), 595, 842)["blocks"][0]
    assert b["type"] == "table" and b["text"] == "H1 | H2\n1 | 2" and b["table"]["n_cols"] == 2


def test_parse_error_salvages_complete_cells_and_flags_retry():
    raw = ('[{"bbox": [0, 0, 100, 50], "category": "Text", "text": "ok one"}, '
           '{"bbox": [0, 60, 100, 90], "category": "Text", "text": "ok two"}, {"bbox": [0, 100, 100, 150], "category": "Text", "text": "trunc')
    p = dots.build_page("d1", _rec(None, perr="unparsed-json: x", raw=raw), 595, 842)
    assert [b["text"] for b in p["blocks"]] == ["ok one", "ok two"]
    q = p["quality"]
    assert q["parse_error"] and q["needs_retry"] and "parse_error" in q["retry_reasons"]


def test_runaway_cell_flags_retry():
    c = [{"bbox": [0, 0, 100, 50], "category": "Text", "text": "the same words " * 200}]
    q = dots.build_page("d1", _rec(c), 595, 842)["quality"]
    assert q["needs_retry"] and "runaway-cell" in q["retry_reasons"]


def test_empty_cell_list_flags_retry_but_picture_only_does_not():
    assert dots.build_page("d1", _rec([]), 595, 842)["quality"]["needs_retry"]
    pic = [{"bbox": [0, 0, 100, 50], "category": "Picture"}]
    assert not dots.build_page("d1", _rec(pic), 595, 842)["quality"]["needs_retry"]


def test_consecutive_duplicate_blocks_removed_and_counted():
    cell = {"bbox": [0, 0, 100, 50], "category": "Text", "text": "same line here"}
    p = dots.build_page("d1", _rec([cell, dict(cell), dict(cell)]), 595, 842)
    assert len(p["blocks"]) == 1 and p["quality"]["duplicated_lines_removed"] == 2


def test_bbox_clamped_into_page_and_dpi_taken_from_record():
    c = [{"bbox": [0, 0, 5000, 5000], "category": "Text", "text": "big"}]
    p = dots.build_page("d1", _rec(c, dpi=150), 595, 842)
    assert p["blocks"][0]["bbox"] == [0.0, 0.0, 595.0, 842.0] and anchors_outside(_doc([p])) == []
    assert p["blocks"][0]["source"]["dpi"] == 150


def test_real_dots_page_fixture_builds_valid_page():
    rec = json.load(open(os.path.join(DATA, "dots_notification_p1.json"), encoding="utf-8"))
    p = dots.build_page("cmxeoft4e00aapg0zpht1qam8", rec, 595.28, 841.89)
    assert p["blocks"] and validate_document(_doc([p], "cmxeoft4e00aapg0zpht1qam8")) == []
    assert anchors_outside(_doc([p], "cmxeoft4e00aapg0zpht1qam8")) == []


# ---------- quality
def test_char_error_proxy_flags_replacement_and_matra_first_words():
    assert Q.char_error_proxy("clean text here") == 0.0
    assert Q.char_error_proxy("ab\ufffd\ufffdcd") > 0.3
    assert Q.char_error_proxy("ि कतन े ा भवन ि नयम ी कत ु ी सड़क") > 0.05


# ---------- Kruti
def test_kruti_converter_patch_table():
    assert KR.to_unicode("ekxks\u00b1") == "\u092e\u093e\u0930\u094d\u0917\u094b\u0902"  # मार्गों


def test_kruti_dedupe_collapses_faux_bold_but_keeps_equal_numbers():
    L = lambda t, y, x=10: {"text": t, "bbox": [x, y, x + 100, y + 10], "bi": 0, "size": 10, "bold": False}
    lines = [L("Sentence of words", 100), L("Sentence of words", 100.4, 10.3), L("Other line text", 112),
             L("Sentence of words", 100.2), L("0.001", 130), L("0.001", 130)]
    kept, removed = pdfpage._dedupe(lines)
    assert [l["text"] for l in kept] == ["Sentence of words", "Other line text", "0.001", "0.001"] and removed == 2


def test_kruti_line_text_converts_only_legacy_spans():
    line = {"spans": [{"text": "ekxks\u00b1", "font": "Kruti Dev 010"}, {"text": " and 3.5 m", "font": "Arial"}]}
    c = {"curly": 0, "notes": []}
    assert pdfpage._line_text(line, {"Kruti Dev 010"}, c) == "\u092e\u093e\u0930\u094d\u0917\u094b\u0902 and 3.5 m"


# ---------- text layer + mixed document
def _pdf(path):
    d = fitz.open()
    p = d.new_page(width=595, height=842)
    p.insert_text((72, 100), "CHAPTER 4 SETBACKS", fontsize=18)
    for i in range(6):
        p.insert_text((72, 140 + i * 14), f"The front setback shall be {i + 3} metres for plots in the residential zone.", fontsize=10)
    p.insert_text((72, 190), "(a) first listed condition that applies here", fontsize=10)
    p.insert_text((290, 825), "12", fontsize=9)
    d.new_page(width=595, height=842)  # blank = scan awaiting OCR
    p3 = d.new_page(width=612, height=792)
    p3.insert_text((72, 100), "x", fontsize=10)
    d.save(path)


def test_mixed_document_classifies_each_page(tmp_path):
    pdf = str(tmp_path / "doc1.pdf")
    _pdf(pdf)
    cells = [{"bbox": [200, 300, 800, 400], "category": "Text", "text": "scanned body text"}]
    doc = build.build_document("doc1", pdf, {3: _rec(cells, page=3)})
    r = {p["page"]: p["reader"] for p in doc["pages"]}
    assert r == {1: "textlayer", 2: "none", 3: "ocr-dots"}
    assert doc["pages"][1]["quality"]["needs_retry"] and "needs-ocr" in doc["pages"][1]["quality"]["retry_reasons"]
    assert doc["pages"][2]["width"] == 612  # page size from the PDF, not assumed A4
    assert validate_document(doc) == [] and anchors_outside(doc) == []
    types = [b["type"] for b in doc["pages"][0]["blocks"]]
    assert "heading" in types and "list_item" in types and "page_footer" in types
    assert doc["stats"]["readers"] == {"textlayer": 1, "none": 1, "ocr-dots": 1}


def test_validator_rejects_bad_documents():
    p = dots.build_page("d1", _rec([{"bbox": [0, 0, 10, 10], "category": "Text", "text": "a"}]), 595, 842)
    bad = _doc([json.loads(json.dumps(p))])
    bad["pages"][0]["blocks"][0]["type"] = "bogus"
    assert validate_document(bad)
    bad2 = _doc([p], doc_id="other")
    assert any("anchor" in e for e in validate_document(bad2))
    p2 = json.loads(json.dumps(p)); p2["blocks"][0]["bbox"] = [0, 0, 9999, 10]
    assert anchors_outside(_doc([p2]))


def test_retry_record_overrides_failed_main_record(tmp_path):
    for sub, perr in (("out", "unparsed-json: x"), ("out-retry", None)):
        d = tmp_path / sub / "stemA"
        d.mkdir(parents=True)
        (d / "p0002.json").write_text(json.dumps(_rec([], page=2, perr=perr)), encoding="utf-8")
    assert build.load_ocr_records(str(tmp_path), "stemA")[2]["parse_error"] is None


def test_sync_needed_only_missing_or_changed(tmp_path):
    (tmp_path / "out" / "s").mkdir(parents=True)
    (tmp_path / "out" / "s" / "p0001.json").write_text("abc")
    listing = {"out/s/p0001.json": 3, "out/s/p0002.json": 5, "out/s/p0003.json": 9}
    (tmp_path / "out" / "s" / "p0003.json").write_text("xx")
    assert needed(listing, str(tmp_path)) == ["out/s/p0002.json", "out/s/p0003.json"]


def test_bare_visarga_becomes_colon_but_real_visarga_stays():
    assert KR.fix_signs("अन्य अपेक्षायें ः- 1") == "अन्य अपेक्षायें :- 1"
    assert KR.fix_signs("दुःख") == "दुःख"


def test_two_column_text_keeps_content_order_not_y_sort(tmp_path):
    d = fitz.open()
    p = d.new_page(width=595, height=842)
    for i in range(5):
        p.insert_text((50, 100 + i * 30), f"left column paragraph number {i} of the text", fontsize=10)
    for i in range(5):
        p.insert_text((320, 100 + i * 30), f"right column paragraph number {i} of the text", fontsize=10)
    f = str(tmp_path / "c.pdf")
    d.save(f)
    doc = build.build_document("c", f)
    texts = [b["text"] for b in doc["pages"][0]["blocks"]]
    assert texts[0].startswith("left") and texts[4].startswith("left") and texts[5].startswith("right")


def test_footer_text_early_in_stream_is_ordered_last(tmp_path):
    d = fitz.open()
    p = d.new_page(width=595, height=842)
    p.insert_text((72, 790), "Dehradun Development Authority bye-laws 2011", fontsize=8)  # footer drawn FIRST
    for i in range(4):
        p.insert_text((72, 100 + i * 30), f"Body paragraph number {i} with ordinary running text here", fontsize=10)
    f = str(tmp_path / "f.pdf")
    d.save(f)
    bl = build.build_document("f", f)["pages"][0]["blocks"]
    assert [b["type"] for b in bl][-1] == "page_footer" and bl[0]["text"].startswith("Body")


def test_schema_file_matches_python_schema():
    from forge_ingest.forge_doc.schema import DOCUMENT_SCHEMA
    p = os.path.join(os.path.dirname(__file__), "..", "forge_ingest", "forge_doc", "forge_document.schema.json")
    assert json.load(open(p, encoding="utf-8")) == DOCUMENT_SCHEMA


def test_bold_phrase_inside_paragraph_is_not_a_heading(tmp_path):
    d = fitz.open()
    p = d.new_page(width=595, height=842)
    p.insert_text((72, 100), "The UIPC would examine and evaluate the project based on its", fontsize=10)
    p.insert_text((72, 114), "contribution to GSDP and investment proposed in the area", fontsize=10, fontname="hebo")
    p.insert_text((72, 128), "and then the final decision lies with the board for acceptance.", fontsize=10)
    f = str(tmp_path / "b.pdf")
    d.save(f)
    assert [b["type"] for b in build.build_document("b", f)["pages"][0]["blocks"]] == ["paragraph"]

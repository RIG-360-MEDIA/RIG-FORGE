"""Triage v2 routes and the page_quality writer (plan ST3.01.01, AR3-01, AR3-06).

Ten fixture pages, one per route plus edge cases, with routes written by hand;
a real 300-page PDF proves there is no page cap; every page gets a row.
"""
import sqlite3

import pypdfium2 as pdfium
import pytest

from forge_ingest import page_quality as PQ
from forge_ingest import triage
from forge_ingest.config import TriageThresholds
from forge_ingest.pdf import PageData, Span

ENGLISH = ("The minimum front setback for a residential plot of area above 150 sqm and up to 300 sqm shall be "
           "3 metres and the rear setback shall be 1.5 metres as given in the table below for all buildings.")
HINDI = "भवन की अधिकतम ऊंचाई सड़क की चौड़ाई के अनुसार होगी तथा भूखंड के क्षेत्रफल के आधार पर सेटबैक निर्धारित किए जाएंगे और यह नियम लागू होगा।"
KRUTI = "600 rd 7-5 lsV cSd dk fu/kkZj.k fd;k tk;sxk rFkk Hkou dh mQapkbZ lM+d dh pkSM+kbZ ds vuqlkj gksxh vkSj ;g fu;e ykxw gksxk"
BROKEN = "ि कतन े ा भवन ि नयम ी कत ु ी सड़क ि लए ू ि नम ा ण े ि कया ि जस े ा ि द ि नयम ि वकास े ि हत"
CIPHER = ("GB !JURGLI_GHIJK*JY*NPTIOK*XUIPY*IK*QJKTMLHGHIJK ZIHS*HSP*JZKPU] XB +IHP*TMUWP^*GKN*TJIL*IKWPTHIOGHIJK] "
          "QB -UP\\GUGHIJK* JY* GLHPUKGHIWP* QJKQP\\H* NPTIOKT: SIOSLIOSHIKO*XJHS*H !22).\"#\"<\"=#(Z\\")


def _page(text, font="Arial", image_coverage=0.0, invisible=False, w=595, h=842):
    spans = [Span(t, font, i * 30.0, 700, i * 30.0 + 25, 712, invisible) for i, t in enumerate(text.split())]
    return PageData(0, w, h, text, spans, image_coverage)


FIXTURES = [
    ("clean English", _page(ENGLISH), set(), triage.KEEP),
    ("clean Hindi (Mangal)", _page(HINDI, "Mangal"), set(), triage.KEEP),
    ("Kruti Dev by font name", _page(KRUTI, "KrutiDev010"), set(), triage.CONVERT),
    ("Kruti Dev by its words", _page(KRUTI, "F3"), {"F3"}, triage.CONVERT),
    ("scan, no text layer", _page("", image_coverage=0.95), set(), triage.OCR),
    ("broken Unicode Devanagari", _page(BROKEN, "Mangal"), set(), triage.OCR),
    ("font cipher text layer", _page(CIPHER), set(), triage.OCR),
    ("blank page", _page(""), set(), triage.REVIEW),
    ("A1 drawing sheet with text", _page(ENGLISH, w=2384, h=1684), set(), triage.DRAWING),
    ("A0 scanned drawing", _page("", image_coverage=0.99, w=3370, h=2384), set(), triage.DRAWING),
]


@pytest.mark.parametrize("name,page,kfonts,expected", FIXTURES, ids=[f[0] for f in FIXTURES])
def test_routes_v2(name, page, kfonts, expected):
    m, f = triage.page_features(page, kfonts)
    route, why = triage.decide_v2(m, f)
    assert route == expected, (name, why)


def test_unknown_route_is_review_never_keep():
    assert triage.normalise_route_v2("ocr_failed") == triage.REVIEW
    assert triage.normalise_route_v2("something new") == triage.REVIEW
    assert triage.normalise_route_v2(triage.EMPTY) == triage.REVIEW
    assert triage.normalise_route_v2(triage.KEEP) == triage.KEEP


def test_drawing_threshold_comes_from_config(monkeypatch):
    monkeypatch.setenv("FORGE_TRIAGE_DRAWING_MIN_PT", "3000")
    th = TriageThresholds()
    m, f = triage.page_features(_page(ENGLISH, w=2384, h=1684), set())
    assert triage.decide_v2(m, f, th)[0] == triage.KEEP


def test_features_recorded():
    m, f = triage.page_features(_page("Plot 1,500 sqm FAR 1.8 setback ३ m " + ENGLISH), set())
    assert f.digit_count == 4 + 3  # 1500, 1.8, 3 (Devanagari) and 150, 300, 3, 1.5 from ENGLISH
    assert 0.0 <= f.script_ratio <= 1.0
    assert f.text_layer_score > 0.5 and not f.legacy_font
    assert (f.width, f.height) == (595, 842)


def test_quality_score_and_verdict():
    good = PQ.quality_score(text_layer_score=0.95, ocr_confidence=None, disagreement_share=0.0, garble_ratio=0.02)
    bad = PQ.quality_score(text_layer_score=None, ocr_confidence=55.0, disagreement_share=0.4, garble_ratio=0.3)
    assert 0.0 <= bad < good <= 1.0
    assert PQ.verdict(good, digit_conflicts=0, table_conflicts=0, catastrophic=False) == ("ok", ())
    assert PQ.verdict(good, digit_conflicts=0, table_conflicts=1, catastrophic=False)[0] == "review"
    assert PQ.verdict(bad, digit_conflicts=0, table_conflicts=0, catastrophic=False)[0] == "review"
    assert PQ.verdict(good, digit_conflicts=0, table_conflicts=0, catastrophic=True)[1] == ("catastrophic reading",)


def _pdf(path, sizes):
    doc = pdfium.PdfDocument.new()
    for w, h in sizes:
        doc.new_page(w, h)
    doc.save(str(path))
    doc.close()


def test_every_page_of_a_300_page_pdf_gets_a_row_no_cap(tmp_path):
    p = tmp_path / "long.pdf"
    _pdf(p, [(595, 842)] * 299 + [(2384, 1684)])
    rows = PQ.rows_for_pdf(str(p), corpus="bylaws", server="nas1", path="/bylaws/long.pdf", doc_id="d1", sha256="ab")
    assert len(rows) == 300
    assert [r.page for r in rows] == list(range(1, 301))
    assert rows[0].route == triage.REVIEW and rows[0].review_reasons  # blank page -> REVIEW, reason kept
    assert rows[-1].route == triage.DRAWING
    store = PQ.PageQualityStore(str(tmp_path / "pq.db"))
    store.upsert(rows)
    store.upsert(rows)  # re-runnable: no duplicate rows
    assert store.count() == 300
    assert store.missing_pages("bylaws", "nas1", "/bylaws/long.pdf", 300) == []
    assert store.missing_pages("bylaws", "nas1", "/bylaws/long.pdf", 302) == [301, 302]
    assert store.route_distribution("bylaws") == {triage.REVIEW: 299, triage.DRAWING: 1}


def test_sql_export_is_parameter_safe():
    row = PQ.PageQualityRow(corpus="nas", server="nas1", path="/a/it's; DROP TABLE x;--.pdf", doc_id=None, sha256="ff",
                            page=1, page_count=1, route=triage.OCR, reason="no text layer; page is an image",
                            text_layer_score=None, script_ratio=0.0, legacy_font=False, page_width=595.0, page_height=842.0,
                            image_share=0.9, digit_count=0)
    sql = PQ.to_sql([row], org="trijya")
    assert "it''s; DROP TABLE x;--.pdf" in sql
    assert sql.count("INSERT INTO public.page_quality") == 1
    assert "ON CONFLICT" in sql and "NULL" in sql


def test_sqlite_schema_matches_the_postgres_columns():
    db = sqlite3.connect(":memory:")
    PQ.PageQualityStore.ensure(db)
    cols = [r[1] for r in db.execute("PRAGMA table_info(page_quality)")]
    assert cols == list(PQ.COLUMNS)


def test_store_rows_round_trip_into_the_load_script(tmp_path):
    p = tmp_path / "two.pdf"
    _pdf(p, [(595, 842), (2384, 1684)])
    store = PQ.PageQualityStore(str(tmp_path / "pq.db"))
    rows = PQ.rows_for_pdf(str(p), corpus="nas", server="nas1", path="/a.pdf", doc_id=None, sha256=None)
    store.upsert(rows)
    assert store.rows() == rows
    assert PQ.to_sql(store.rows()).count("INSERT INTO") == 2

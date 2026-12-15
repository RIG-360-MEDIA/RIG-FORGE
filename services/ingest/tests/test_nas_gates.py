"""K05 quality gates for NAS files (plan ST6.04.03): each check fires on its fixture."""
from forge_ingest import nas_gates as G
from forge_ingest.layout import Table


def test_short_text_on_an_image_page():
    assert G.page_text_vs_image(chars=40, image_share=0.9)
    assert G.page_text_vs_image(chars=2500, image_share=0.9) is None  # a scan with a real OCR layer
    assert G.page_text_vs_image(chars=40, image_share=0.0) is None  # a short text page


def test_digit_disagreement_between_text_layer_and_ocr():
    assert G.digits_reconciled("Plot 1500 sqm, FAR 1.8", "Plot t500 sqm, FAR 1.8")
    assert G.digits_reconciled("Plot 1,500 sqm", "Plot 1500 sqm") is None
    assert G.digits_reconciled("Plot 1500 sqm", None) is None  # nothing to compare


def test_table_cells_vs_ruled_lines():
    collapsed = Table(page_start=1, page_end=1, rows=[["a", "b"], ["c", "d"]], header_rows=1, ncols=2)
    assert G.table_cells_vs_lines(collapsed, text_lines=40)
    ok = Table(page_start=1, page_end=1, rows=[["h1", "h2"]] + [[str(i), str(i * 2)] for i in range(20)], header_rows=1, ncols=2)
    assert G.table_cells_vs_lines(ok, text_lines=21) is None


def test_every_failing_file_goes_to_review_with_counts():
    pages = [
        {"page": 1, "chars": 30, "image_share": 0.95, "text_layer": None, "ocr_text": None},
        {"page": 2, "chars": 900, "image_share": 0.1, "text_layer": "FAR 1.8 on 1500", "ocr_text": "FAR 1.8 on t500"},
        {"page": 3, "chars": 900, "image_share": 0.0, "text_layer": "fine", "ocr_text": None},
    ]
    verdict = G.check_file(pages, tables=[])
    assert verdict.review
    assert verdict.counts == {"short_text_on_image": 1, "digit_disagreement": 1}
    assert [p for p, _ in verdict.reasons] == [1, 2]
    clean = G.check_file([pages[2]], tables=[])
    assert not clean.review and clean.counts == {}

import math

from forge_ingest import tables
from forge_ingest.layout import TABLE, TEXT, Block, Table

HEADER = ["Plot area (sqm)", "Front", "Rear", "Side 1", "Side 2"]


def _t(page, rows, header_rows=1):
    return Block(TABLE, page, "", (0, 0, 500, 700), 0, Table(page, page, [r[:] for r in rows], header_rows, len(rows[0]), boxes=[(page, (0, 0, 500, 700))]))


def test_parse_band_forms():
    assert tables.parse_band("up to 150") == (0, 150)
    assert tables.parse_band(">150 to 300") == (150, 300)
    assert tables.parse_band("35 to <150") == (35, 150)
    assert tables.parse_band("151-300 sq.m.") == (151, 300)
    assert tables.parse_band("1200 and above") == (1200, math.inf)
    assert tables.parse_band("Above 1200") == (1200, math.inf)
    assert tables.parse_band("१५० तक") == (0, 150)
    assert tables.parse_band("Residential") is None


def test_stitch_repeated_header_dropped():
    a = _t(4, [HEADER, ["up to 150", "1", "0", "0", "0"], [">150 to 300", "3", "1.5", "0", "0"]])
    b = _t(5, [HEADER, [">300 to 500", "3", "3", "0", "0"], [">500 to 1200", "4.5", "4.5", "1.5", "0"]])
    out, merges = tables.stitch([a, b])
    assert merges == 1 and len(out) == 1
    t = out[0].table
    assert (t.page_start, t.page_end, t.pieces, len(t.body), t.stitched_headers_dropped) == (4, 5, 2, 4, 1)
    assert tables.validate(t) == []


def test_stitch_headerless_continuation_and_unflagged_repeat():
    a = _t(4, [HEADER, ["up to 150", "1", "0", "0", "0"]])
    b = _t(5, [[">150 to 300", "3", "1.5", "0", "0"]], header_rows=0)
    out, merges = tables.stitch([a, b])
    assert merges == 1 and len(out[0].table.body) == 2
    c = _t(4, [HEADER, ["up to 150", "1", "0", "0", "0"]])
    d = _t(5, [HEADER, [">150 to 300", "3", "1.5", "0", "0"]], header_rows=0)
    out, _ = tables.stitch([c, d])
    assert len(out[0].table.body) == 2 and out[0].table.stitched_headers_dropped == 1


def test_no_stitch_when_columns_differ_or_text_between_or_page_gap():
    a = _t(4, [HEADER, ["up to 150", "1", "0", "0", "0"]])
    b = _t(5, [["x", "y", "z"], ["1", "2", "3"]], header_rows=0)
    assert tables.stitch([a, b])[1] == 0
    c = _t(5, [HEADER, ["a", "1", "0", "0", "0"]], header_rows=0)
    assert tables.stitch([a, Block(TEXT, 5, "Note: ..."), c])[1] == 0
    assert tables.stitch([a, _t(7, [HEADER, ["a", "1", "0", "0", "0"]], 0)])[1] == 0


def test_different_header_is_a_new_table():
    a = _t(4, [HEADER, ["up to 150", "1", "0", "0", "0"]])
    b = _t(5, [["Use", "FAR", "Coverage", "Height", "Notes"], ["Shop", "1.5", "60", "12", "-"]])
    assert tables.stitch([a, b])[1] == 0


def test_band_gap_and_overlap_flagged():
    gap = Table(1, 1, [HEADER, ["up to 150", "1", "0", "0", "0"], [">200 to 300", "3", "1", "0", "0"], [">300 to 500", "3", "3", "0", "0"]], 1, 5)
    assert any(i.startswith("band_gap") for i in tables.validate(gap))
    ov = Table(1, 1, [HEADER, ["up to 150", "1", "0", "0", "0"], [">120 to 300", "3", "1", "0", "0"], [">300 to 500", "3", "3", "0", "0"]], 1, 5)
    assert any(i.startswith("band_overlap") for i in tables.validate(ov))
    ok = Table(1, 1, [HEADER, ["0-150", "1", "0", "0", "0"], ["151-300", "3", "1", "0", "0"], ["301-500", "3", "3", "0", "0"]], 1, 5)
    assert tables.validate(ok) == []


def test_silent_failures_flagged():
    t = Table(1, 1, [HEADER, ["a", "1", "", "", ""]], 1, 5)
    assert any(i.startswith("rows_missing") for i in tables.validate(t, text_lines=40))
    d = Table(1, 1, [HEADER, ["a", "1", "2", "3", "4"], ["a", "1", "2", "3", "4"]], 1, 5)
    assert any(i.startswith("duplicate_rows") for i in tables.validate(d))


def test_label_column_lost_on_continuation():
    a = _t(4, [HEADER] + [[f"r{i}", "1", "2", "3", "4"] for i in range(5)])
    b = _t(5, [["", "1", "2", "3", "4"] for _ in range(5)], header_rows=0)
    out, _ = tables.stitch([a, b])
    assert any(i.startswith("label_column_lost") for i in tables.validate(out[0].table))


def test_verbalise_row_uses_headers():
    s = tables.verbalise_row([HEADER], [">150 to 300", "3", "1.5", "0", "0"])
    assert s == "Plot area (sqm): >150 to 300; Front: 3; Rear: 1.5; Side 1: 0; Side 2: 0"


def test_rows_missing_tolerates_wrapped_cells():
    t = Table(1, 1, [HEADER] + [["a", "1", "2", "3", "4"]] * 12, 1, 5)
    assert not any(i.startswith("rows_missing") for i in tables.validate(t, text_lines=55))
    tiny = Table(1, 1, [HEADER, ["a", "1", "2", "3", "4"]], 1, 5)
    assert any(i.startswith("rows_missing") for i in tables.validate(tiny, text_lines=120))

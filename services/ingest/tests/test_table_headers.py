"""Tables with headers, parents and a review queue (plan ST2.06.03)."""
from forge_ingest import struct_v2 as S
from forge_ingest import table_review as R
from forge_ingest import tables as T
from forge_ingest.layout import TABLE, TEXT, Block, Table


def tbl(page, rows, header_rows=1, page_end=None, caption=""):
    t = Table(page, page_end or page, [list(r) for r in rows], header_rows, max(len(r) for r in rows), caption)
    return Block(TABLE, page, "", (), 0, t)


def rows_of(res):
    return [u for u in res.units if u.kind == "table_row"]


def test_multi_page_table_keeps_headers():
    a = tbl(12, [["Plot area", "Ground coverage", "FAR"], ["up to 500 square metre", "75%", "1.75"]])
    b = tbl(13, [["Plot area", "Ground coverage", "FAR"], ["501-1000 square metre", "70%", "1.5"]])
    blocks, merges = T.stitch([a, b])
    assert merges == 1
    rows = rows_of(S.chunk_blocks(blocks))
    assert all("Ground coverage:" in r.text for r in rows)


def test_gnida_p13_row_carries_coverage_header_across_a_break():
    # the continuation could not be stitched (a caption sits between): the
    # header of the table just before, same columns, is carried over.
    a = tbl(12, [["Plot area", "Ground coverage", "FAR"], ["up to 500 square metre", "75%", "1.75"]])
    note = Block(TEXT, 13, "Table 3 continued from the previous page of these regulations for industrial plots.")
    b = tbl(13, [["501-1000 square metre", "70%", "1.5"], ["1001-5000 square metre", "65%", "1.5"]], header_rows=0)
    rows = rows_of(S.chunk_blocks([a, note, b]))
    r = next(r for r in rows if r.text.startswith("Plot area: 501-1000"))
    assert "Ground coverage: 70%" in r.text
    assert not r.header_less


def test_merged_cell_header_two_levels():
    t = tbl(4, [["Plot size", "Setbacks", "Setbacks"], ["", "Front", "Rear"], ["up to 150", "3", "1.5"]], header_rows=2)
    rows = rows_of(S.chunk_blocks([t]))
    assert rows[0].text == "Plot size: up to 150; Setbacks / Front: 3; Setbacks / Rear: 1.5"


def test_row_parent_is_the_whole_table():
    res = S.chunk_blocks([tbl(4, [["Use", "ECS"], ["Office", "1 per 100 sqm"], ["Hotel", "1 per room"]])])
    rows = rows_of(res)
    whole = [u for u in res.units if u.kind == "table"]
    assert whole and all(r.parent_id == whole[0].table_id for r in rows)
    assert all(u.table_id == whole[0].table_id for u in res.units)


def test_validation_catches_a_dropped_column():
    t = Table(4, 4, [["Use", "ECS", "Visitors"], ["Office", "1", ""], ["Hotel", "2", ""], ["Shop", "3", ""]], 1, 3)
    issues = T.validate_struct(t, t.header)
    assert any(i.startswith("empty_column") for i in issues)
    res = S.chunk_blocks([Block(TABLE, 4, "", (), 0, t)])
    assert all(u.quality == "review" for u in res.units)
    assert res.tables[0]["issues"]


def test_header_less_table_flagged():
    t = tbl(9, [["12", "3.5", "1.2"], ["15", "4.5", "1.5"]], header_rows=0)
    res = S.chunk_blocks([t])
    assert all(r.header_less for r in rows_of(res))
    assert any(i.startswith("header_missing") for i in res.tables[0]["issues"])
    assert S.stats(res.units, res.tables)["header_less_rows"] == 2


def test_review_queue_priority():
    gold = R.Gold(quotes=["1 per 100 sqm"], numeric_docs={"doc-b"})
    tables = [
        {"table_id": "t1", "page": 3, "page_end": 3, "issues": ["empty_rows: 2 of 5"], "text": "Office: 1 per 100 sqm"},
        {"table_id": "t2", "page": 4, "page_end": 5, "issues": [], "text": "clean"},
        {"table_id": "t3", "page": 6, "page_end": 6, "issues": ["band_gap: rows 1-2"], "text": "other"},
    ]
    q = R.rows("doc-a", tables, gold)
    assert [(r["id"], r["priority"]) for r in q] == [("doc-a:t1", 1), ("doc-a:t3", 3)]
    assert R.rows("doc-b", tables[2:], gold)[0]["priority"] == 2
    assert q[0]["failedChecks"] == ["empty_rows: 2 of 5"] and q[0]["pageEnd"] == 3

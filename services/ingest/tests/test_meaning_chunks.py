"""Step 5: chunking by meaning (provisions, table rows, context headers).

Written before the implementation. Each test names the failure it guards:
F-07 (no context), F-08 (short numeric chunks dropped), struct v2 losses
(headers lost, whole-table duplicates, 'vibhinn' false positive).
"""
import json
import re
from pathlib import Path

from forge_ingest import meaning_chunks as M
from forge_ingest import meaning_adapters as A
from forge_ingest.layout import CAPTION, HEADING, LIST, TABLE, TEXT, Block, Table

META = M.Meta(doc_id="doc1", pdf="doc1.pdf", state="Uttarakhand", authority="MDDA", title="Bye-laws 2011")
SAMPLES = Path(__file__).parent / "data" / "dots"


def _tbl(rows, header_rows=1, caption="", page=3):
    ncols = max(len(r) for r in rows)
    return Block(TABLE, page, "", (), 0, Table(page, page, [r + [""] * (ncols - len(r)) for r in rows], header_rows, ncols, caption))


def _big_table(n=20, caption="Table 2: Setbacks"):
    rows = [["Plot area (sqm)", "Front setback (m)", "FAR"]]
    for i in range(n):
        rows.append([f">{100 + 50 * i} to {150 + 50 * i}", f"{3 + i % 3}.0", f"1.{i % 9}5"])
    return _tbl(rows, caption=caption)


def test_table_rows_keep_headers_and_caption():
    res = M.chunk_blocks([_big_table()], META)
    rows = [c for c in res.chunks if c.kind == "table_row"]
    assert len(rows) == 20
    for c in rows:
        for h in ("Plot area (sqm)", "Front setback (m)", "FAR"):
            assert h in c.text
        assert "Table 2: Setbacks" in c.text


def test_no_row_split_and_one_chunk_per_row():
    res = M.chunk_blocks([_big_table(30)], META)
    rows = [c for c in res.chunks if c.kind == "table_row"]
    assert [c.row_index for c in rows] == list(range(30))
    for i, c in enumerate(rows):
        assert f">{100 + 50 * i} to {150 + 50 * i} | {3 + i % 3}.0 | 1.{i % 9}5" in c.text
    # the whole table is not also embedded as a second copy of every row
    assert not [c for c in res.chunks if c.kind == "table"]


def test_small_table_stays_together():
    t = _tbl([["Use", "Max height (m)"], ["Residential", "15"], ["Commercial", "21"], ["Industrial", "18"]], caption="Heights")
    res = M.chunk_blocks([t], META)
    assert [c.kind for c in res.chunks] == ["table"]
    for w in ("Residential", "Commercial", "Industrial", "Max height (m)", "Heights"):
        assert w in res.chunks[0].text


def test_group_row_is_repeated_on_the_rows_below_it():
    rows = [["Plot", "Setback", "FAR"], ["Residential zone", "", ""]]
    rows += [[f"{i}0 sqm", "3", "1.5"] for i in range(1, 12)]
    rows += [["Commercial zone", "", ""]] + [[f"{i}00 sqm", "4", "2.0"] for i in range(1, 6)]
    res = M.chunk_blocks([_tbl(rows)], META)
    r = [c for c in res.chunks if c.kind == "table_row"]
    assert len(r) == 16  # the two group rows are labels, not rows
    assert "Residential zone" in r[0].text and "Residential zone" in r[10].text
    assert "Commercial zone" in r[11].text and "Residential zone" not in r[11].text


def test_headerless_continuation_borrows_the_header_of_the_table_before():
    first = _big_table(15)
    second = _tbl([[">1000 to 1500", "6.0", "1.25"]] * 14, header_rows=0, page=4)
    res = M.chunk_blocks([first, second], META)
    cont = [c for c in res.chunks if c.kind == "table_row" and c.page == 4]
    assert len(cont) == 14 and all("Front setback (m)" in c.text for c in cont)
    assert not any(c.header_missing for c in cont)


def test_short_numeric_row_is_never_dropped_F08():
    rows = [["Plot", "Setback", "FAR"]] + [[f"{i}", "3", "1.5"] for i in range(1, 15)]
    res = M.chunk_blocks([_tbl(rows)], META)
    assert len([c for c in res.chunks if c.kind == "table_row"]) == 14
    assert any(sum(ch.isalpha() for ch in c.text) < 200 for c in res.chunks)
    # a number-only provision is kept too
    res = M.chunk_blocks([Block(TEXT, 1, "4.2.1 FAR 1.75")], META)
    assert len(res.chunks) == 1 and "1.75" in res.chunks[0].text


def test_clause_numbers_english():
    blocks = [
        Block(HEADING, 1, "CHAPTER 4 Setbacks"),
        Block(HEADING, 1, "4.2 Residential"),
        Block(TEXT, 1, "4.2.1 Front setback. Every residential plot shall leave a front setback of three metres."),
        Block(TEXT, 2, "4.2.2 Rear setback. A rear setback of two metres is required."),
    ]
    res = M.chunk_blocks(blocks, META)
    nums = [c.number for c in res.chunks]
    assert "4.2.1" in " ".join(nums) and "4.2.2" in " ".join(nums) or "4.2" in nums
    c = next(c for c in res.chunks if "front setback of three" in c.text)
    assert "4.2.1" in c.text and c.context_header.startswith("Uttarakhand > MDDA > Bye-laws 2011")
    assert "4.2" in c.context_header


def test_clause_numbers_devanagari_numerals_and_letters():
    assert M.parse_marker("४.२.१ सेटबैक. प्रत्येक आवासीय भूखंड पर").number == "4.2.1"
    assert M.parse_marker("नियम 12. भवन की ऊँचाई").number == "12"
    m = M.parse_marker("(क) भूखंड का क्षेत्रफल")
    assert m is not None and m.kind == "alpha"
    assert M.parse_marker("अध्याय ४ भवन निर्माण").kind == "chapter"
    # a measurement is not a clause
    assert M.parse_marker("15 m wide road shall be provided") is None
    assert M.parse_marker("1.75 is the FAR for plots up to 500 sqm") is None


def test_devanagari_clause_in_a_chunk():
    blocks = [Block(TEXT, 5, "४.२.१ सेटबैक. प्रत्येक आवासीय भूखंड पर सामने तीन मीटर की सेटबैक छोड़ी जाएगी।")]
    res = M.chunk_blocks(blocks, META)
    assert res.chunks[0].number == "4.2.1" and res.chunks[0].lang == "hi"
    assert res.chunks[0].page == 5


def test_context_header_is_prepended_for_embedding_and_stored_apart():
    blocks = [Block(HEADING, 1, "4.2.1 Setbacks"), Block(TEXT, 1, "Front setback shall be three metres in residential use.")]
    c = M.chunk_blocks(blocks, META).chunks[0]
    assert c.context_header == "Uttarakhand > MDDA > Bye-laws 2011 > 4.2.1 Setbacks"
    assert c.embed_text == c.context_header + "\n" + c.text
    assert c.context_header not in c.text


def test_vibhinn_false_positive_heading_survives():
    # struct v2 raised GarbledPrefixError on the real word विभिन्न
    blocks = [Block(HEADING, 1, "विभिन्न प्रकार के भवनों के लिए"), Block(TEXT, 1, "भिन्न उपयोग के भवनों के लिए अलग नियम लागू होंगे और सभी पर लागू होंगे।")]
    res = M.chunk_blocks(blocks, META)
    assert "विभिन्न प्रकार के भवनों के लिए" in res.chunks[0].context_header
    assert not M.is_garbled("विभिन्न प्रकार")
    assert not M.is_garbled("भिन्न")


def test_garbled_title_is_left_out_of_the_header_not_fatal():
    # BIS SP 73 Hindi title, matra before the consonant: struct v2 stopped 17 files on it
    assert M.is_garbled("मानकीकृत विकास एिं भिन वनमााण")
    meta = M.Meta(doc_id="b", pdf="b.pdf", state="Kerala", authority="BIS", title="मानकीकृत विकास एिं भिन वनमााण")
    res = M.chunk_blocks([Block(TEXT, 1, "1.1 Scope. These regulations apply to all buildings in the state.")], meta)
    assert "एिं" not in res.chunks[0].context_header and res.chunks[0].context_header.startswith("Kerala > BIS")


def test_size_bounds_and_overlap_written_once():
    sents = [f"Sentence number {i} says that the building shall comply with rule {i} of the schedule." for i in range(80)]
    blocks = [Block(TEXT, 1, "7.1 Compliance. " + " ".join(sents))]
    res = M.chunk_blocks(blocks, META)
    assert len(res.chunks) > 3
    for c in res.chunks:
        assert len(c.text) <= M.Config().max_chars
        assert c.text.rstrip().endswith(".")
    for a, b in zip(res.chunks, res.chunks[1:]):
        # one sentence of overlap, written once at the start of the next piece
        last = re.findall(r"Sentence number \d+", a.text)[-1]
        assert b.text.count(last) == 1
        assert b.overlap_chars > 0 and b.text.startswith(a.text.split(". ")[-1][:20]) or last in b.text
    # overlap is never doubled: no sentence appears twice in one chunk
    for c in res.chunks:
        found = re.findall(r"Sentence number \d+", c.text)
        assert len(found) == len(set(found))


def test_long_clause_splits_at_sub_clause_boundaries_first():
    body = " ".join(["The owner shall provide adequate means of access to the building."] * 8)
    blocks = [Block(TEXT, 1, "9.1 Access. " + body)]
    blocks += [Block(TEXT, 1, f"({chr(97 + i)}) {body}") for i in range(5)]
    res = M.chunk_blocks(blocks, META)
    for c in res.chunks:
        assert len(c.text) <= M.Config().max_chars
    starts = [c.text.lstrip()[:3] for c in res.chunks]
    assert any(s.startswith("(") for s in starts)  # a chunk begins at a sub-clause marker


def test_small_clause_group_is_packed_not_dropped():
    blocks = [Block(TEXT, 1, "3.1 Definitions. Area means plot area."),
              Block(TEXT, 1, "3.2 Height. Height means vertical distance."),
              Block(TEXT, 1, "3.3 Road. Road means public way.")]
    res = M.chunk_blocks(blocks, META)
    joined = " ".join(c.text for c in res.chunks)
    for w in ("Area means", "Height means", "Road means"):
        assert w in joined
    assert len(res.chunks) < 3  # siblings packed up to the target size


def test_pages_are_kept_and_a_clause_across_pages_has_page_end():
    blocks = [Block(TEXT, 7, "5.1 Parking. Parking shall be provided as follows."), Block(TEXT, 8, "Two spaces per dwelling unit shall be provided.")]
    c = M.chunk_blocks(blocks, META).chunks[0]
    assert (c.page, c.page_end) == (7, 8)
    assert c.anchors and c.anchors[0][0] == 7


def test_parent_ids_and_parent_text_for_expansion():
    res = M.chunk_blocks([_big_table(20)], META)
    rows = [c for c in res.chunks if c.kind == "table_row"]
    assert len({c.parent_id for c in rows}) == 1
    p = res.parents[rows[0].parent_id]
    assert "Front setback (m)" in p["text"] and ">100 to 150" in p["text"] and ">1050 to 1100" in p["text"]
    assert not any(p["text"] in c.text for c in rows)


def test_running_headers_and_page_numbers_are_dropped():
    blocks = []
    for pg in range(1, 7):
        blocks.append(Block(TEXT, pg, "UTTARAKHAND BUILDING BYE-LAWS 2011"))
        blocks.append(Block(TEXT, pg, f"{pg}.1 Rule {pg}. This rule number {pg} applies to every building in the state area."))
        blocks.append(Block(TEXT, pg, str(pg)))
    res = M.chunk_blocks(blocks, META)
    assert not any("UTTARAKHAND BUILDING BYE-LAWS 2011" in c.text for c in res.chunks)
    assert sum(c.text.count("applies to every building") for c in res.chunks) == 6


def test_kruti_converted_text_abbreviation_sign_is_not_a_sentence_end():
    # kruti_convert maps the abbreviation sign to U+0970; it must not split a clause
    text = "नियम 3. एल॰एम॰आई॰जी॰ श्रेणी के भूखंडों के लिए सेटबैक तीन मीटर होगा। अन्य के लिए चार मीटर होगा।"
    blocks = A.blocks_from_plain_text(text, 12)
    res = M.chunk_blocks(blocks, META)
    assert len(res.chunks) == 1 and "एल॰एम॰आई॰जी॰" in res.chunks[0].text
    assert res.chunks[0].number == "3" and res.chunks[0].page == 12
    assert len(M.sentences("एल॰एम॰आई॰जी॰ श्रेणी के लिए। दूसरा वाक्य।")) == 2


def test_sentence_split_ignores_decimals_and_abbreviations():
    s = M.sentences("The FAR is 1.75 for plots up to 500 sq.m. in area. Setback is 3.0 m. No. 5 applies.")
    assert len(s) == 3 and s[0].endswith("area.")


def test_dots_json_adapter_layout_cells_to_blocks():
    files = sorted(SAMPLES.glob("*.json"))
    assert files, "sample dots.ocr pages are copied under tests/data/dots"
    kinds = set()
    for f in files:
        page = json.loads(f.read_text(encoding="utf-8"))
        blocks = A.blocks_from_dots(page)
        kinds |= {b.kind for b in blocks}
        assert all(b.page == page["page"] for b in blocks)
        assert all(b.kind != "page_header" for b in blocks)
        res = M.chunk_blocks(blocks, META)
        assert res.chunks, f.name
        for c in res.chunks:
            assert c.page == page["page"]
    assert TABLE in kinds and TEXT in kinds


def test_dots_html_table_with_spans_becomes_a_grid():
    html = "<table><thead><tr><td rowspan='2'>Use</td><td colspan='2'>Setback (m)</td></tr><tr><td>Front</td><td>Rear</td></tr></thead><tbody><tr><td>Res</td><td>3</td><td>2</td></tr></tbody></table>"
    t = A.table_from_html(html, 4)
    assert t.header_rows == 2 and t.ncols == 3
    assert t.rows[2] == ["Res", "3", "2"]
    hdr = M.column_names(t.header)
    assert hdr == ["Use", "Setback (m) / Front", "Setback (m) / Rear"]


def test_chunk_ids_are_unique_and_stable():
    blocks = [Block(TEXT, 1, "1.1 A. First clause text here."), Block(TEXT, 1, "1.2 B. Second clause text here."), _big_table(12)]
    a = M.chunk_blocks(blocks, META)
    b = M.chunk_blocks(blocks, META)
    assert [c.chunk_id for c in a.chunks] == [c.chunk_id for c in b.chunks]
    assert len({c.chunk_id for c in a.chunks}) == len(a.chunks)


def test_marker_alone_on_a_line_joins_its_text_and_no_stub_chunks():
    text = "(7)\nटाईप ऑफ कन्सट्रक्शन सुनिश्चित किया जाएगा।\n(8)\n(9)\nभवन की ऊँचाई तीन मीटर होगी।"
    blocks = A.blocks_from_plain_text(text, 3)
    assert blocks[0].text.startswith("(7) टाईप")
    res = M.chunk_blocks(blocks, META)
    assert all(len(c.text) > 8 for c in res.chunks)
    joined = " ".join(c.text for c in res.chunks)
    assert "सुनिश्चित" in joined and "तीन मीटर" in joined


def test_a_marker_only_neighbour_leads_the_next_big_clause():
    big = " ".join(["The owner shall provide adequate means of access to the building."] * 25)
    blocks = [Block(TEXT, 1, "2.1 Scope."), Block(TEXT, 1, "2.2 Access. " + big)]
    res = M.chunk_blocks(blocks, META)
    assert res.chunks[0].text.startswith("2.1 Scope.")  # not a stub chunk of its own
    assert all(len(c.text) > 30 for c in res.chunks)


def test_long_row_is_written_once_not_twice():
    cause = "Shaft running off center because of worn bearing. " * 40
    rows = [["Trouble", "Cause"]] + [[f"T{i}", cause if i == 3 else "short cause text"] for i in range(15)]
    res = M.chunk_blocks([_tbl(rows)], META)
    long = [c for c in res.chunks if c.row_index == 3]
    assert len(long) == 1 and long[0].text.count("Shaft running off center") == 40
    assert len(long[0].text) < 2300 and "Row:" not in long[0].text


def test_row_groups_pack_consecutive_rows_with_the_header_once():
    cfg = M.Config(row_group_chars=400)
    res = M.chunk_blocks([_big_table(30)], META, cfg)
    rows = [c for c in res.chunks if c.kind == "table_row"]
    assert 1 < len(rows) < 30
    assert all(c.text.count("Columns:") == 1 and "Front setback (m)" in c.text for c in rows)
    seen = [i for c in rows for i in range(c.row_index, c.row_end + 1)] if all(c.row_end >= 0 for c in rows if c.row_end != c.row_index) else None
    for i in range(30):
        cell = f">{100 + 50 * i} to {150 + 50 * i} | {3 + i % 3}.0 | 1.{i % 9}5"
        assert sum(c.text.count(cell) for c in rows) == 1  # each row once, whole
    assert all(len(c.text) <= 400 + 200 for c in rows)

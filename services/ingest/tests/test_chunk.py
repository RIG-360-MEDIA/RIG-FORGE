import unicodedata

from forge_ingest import chunk as C
from forge_ingest.layout import HEADING, TABLE, TEXT, Block, Table

META = {"state": "Uttarakhand", "authority": "MDDA", "title": "Uttarakhand Building Bye-laws 2016"}


def test_no_cut_inside_a_cluster():
    s = "क्षेत्र" * 400  # conjuncts with virama everywhere
    for piece in C.split_long(s, 100, 20):
        assert unicodedata.category(piece[0])[0] != "M"
        assert piece[0] != "\u094d"
    for i in range(1, len(s)):
        b = C.boundary_at_or_before(s, i)
        assert b == 0 or (s[b - 1] not in C._JOINERS and unicodedata.category(s[b])[0] != "M")


def test_surrogate_pairs_never_split():
    s = "a\U0001D465b" * 500
    for piece in C.split_long(s, 37, 5):
        piece.encode("utf-8")  # raises on a lone surrogate


def test_nfc_and_invisible_strip():
    decomposed = "क़"  # KA + NUKTA -> NFC keeps it decomposed (composition exclusion)
    assert C.normalise("a\u200bb\u00adc" + decomposed) == "abc" + unicodedata.normalize("NFC", decomposed)
    assert C.normalise("\u200d\u200c") == "\u200d\u200c"


def test_clause_paths_and_prefix():
    blocks = [
        Block(HEADING, 1, "CHAPTER 3 Setbacks"),
        Block(HEADING, 1, "3.2 Residential"),
        Block(TEXT, 1, "3.2.4 Setbacks for residential plots shall be as follows and apply to all detached houses in the area."),
        Block(HEADING, 2, "3.3 Commercial"),
        Block(TEXT, 2, "Commercial buildings shall keep a front setback of six metres from the road edge at all times."),
    ]
    chunks = C.chunk_blocks(blocks, META)
    assert [c.clause_path for c in chunks] == [
        ["CHAPTER 3 Setbacks", "3.2 Residential", "3.2.4 Setbacks for residential plots shall be as follows"],
        ["CHAPTER 3 Setbacks", "3.3 Commercial"],
    ]
    assert chunks[1].prefix == "[Uttarakhand | MDDA | Uttarakhand Building Bye-laws 2016 | CHAPTER 3 Setbacks > 3.3 Commercial]"
    assert chunks[1].embed_text.startswith(chunks[1].prefix + "\n")


def test_table_rows_carry_headers_and_whole_table_kept():
    t = Table(4, 5, [["Plot area (sqm)", "Front", "Rear"], ["up to 150", "1", "0"], [">150 to 300", "3", "1.5"]], 1, 3, caption="Table 3.2")
    chunks = C.chunk_blocks([Block(HEADING, 4, "3.2.4 Setbacks"), Block(TABLE, 4, "", (), 0, t)], META)
    rows = [c for c in chunks if c.kind == "table_row"]
    assert rows[1].text == "Table 3.2: Plot area (sqm): >150 to 300; Front: 3; Rear: 1.5"
    assert rows[1].row_text == ">150 to 300 3 1.5"
    assert (rows[1].page, rows[1].page_end) == (4, 5)
    whole = [c for c in chunks if c.kind == "table"]
    assert len(whole) == 1 and "| >150 to 300 | 3 | 1.5 |" in whole[0].text


def test_headerless_table_uses_word_row_as_header():
    t = Table(1, 1, [["Use", "FAR"], ["Residential", "1.5"], ["Commercial", "2.0"]], 0, 2)
    rows = [c for c in C.chunk_blocks([Block(TABLE, 1, "", (), 0, t)], META) if c.kind == "table_row"]
    assert rows[0].text == "Use: Residential; FAR: 1.5"


def test_long_clause_splits_with_overlap_under_target():
    text = ("The owner shall provide parking as per table. " * 80).strip()
    chunks = C.chunk_blocks([Block(TEXT, 1, text)], META)
    assert len(chunks) > 2 and all(len(c.text) <= C.TARGET_CHARS for c in chunks)


def test_column_number_row_skipped():
    t = Table(1, 1, [["Sl No.", "Description", "Area"], ["(1)", "(2)", "(3)"], ["1", "Hostel", "9"]], 1, 3)
    rows = [c for c in C.chunk_blocks([Block(TABLE, 1, "", (), 0, t)], META) if c.kind == "table_row"]
    assert [r.row_text for r in rows] == ["1 Hostel 9"]

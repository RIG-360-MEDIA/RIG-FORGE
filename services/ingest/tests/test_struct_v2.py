"""Struct index v2 units (plan ST2.06.04): page anchors, parent-child short
units, flag defaults, and the projection bridge carrying the v2 fields."""
from forge_ingest import chunk as C
from forge_ingest import projection as P
from forge_ingest import struct_v2 as S
from forge_ingest.layout import HEADING, LIST, TEXT, Block


def test_flag_off_by_default(monkeypatch):
    monkeypatch.delenv("FORGE_STRUCT_V2", raising=False)
    assert not S.enabled()
    monkeypatch.setenv("FORGE_STRUCT_V2", "1")
    assert S.enabled()


def test_page_anchors_on_every_unit():
    res = S.chunk_blocks([Block(HEADING, 3, "4.1 Open space"), Block(TEXT, 3, "Every plot above 1000 square metres keeps 15 percent as open space."),
                          Block(TEXT, 4, "The open space shall be at ground level and open to the sky at all times.")])
    for u in res.units:
        assert u.page >= 1 and u.page_end >= u.page
    assert (res.units[0].page, res.units[0].page_end) == (3, 4)


def test_short_siblings_share_a_parent_for_embedding():
    blocks = [Block(HEADING, 1, "5 Parking"),
              Block(LIST, 1, "(a) Offices: one car space per 100 sqm."),
              Block(LIST, 1, "(b) Hotels: one car space per two rooms."),
              Block(LIST, 1, "(c) Hospitals: one car space per four beds."),
              Block(HEADING, 2, "6 Height"),
              Block(LIST, 2, "(a) Height up to 15 m without fire approval.")]
    units = [u for u in S.chunk_blocks(blocks).units if u.kind == "text"]
    parking = units[:3]
    assert len({u.parent_id for u in parking}) == 1 and parking[0].parent_id
    # the small unit stays the retrieval key; the parent text is embedded
    assert parking[1].text.startswith("(b) Hotels")
    assert "(a) Offices" in parking[1].embed_text and "(c) Hospitals" in parking[1].embed_text
    # never across clauses of different parents
    assert units[3].parent_id != parking[0].parent_id
    assert len(parking[0].embed_body) <= S.PARENT_MAX_CHARS


def test_long_units_keep_their_own_text():
    long_text = "The building line shall be kept clear of every projection. " * 10
    units = S.chunk_blocks([Block(HEADING, 1, "8 Projections"), Block(TEXT, 1, long_text)]).units
    assert units[0].parent_id == "" and units[0].embed_body == ""


def test_v1_chunker_unchanged_by_v2_module():
    meta = {"state": "Uttarakhand", "authority": "MDDA", "title": "UK Bye-laws"}
    chunks = C.chunk_blocks([Block(HEADING, 1, "3.2 Residential"), Block(TEXT, 1, "Setbacks shall be as in the table below for all plots.")], meta)
    assert chunks[0].prefix.startswith("[Uttarakhand | MDDA")
    assert C.CHUNKER_VERSION.startswith("struct v1")


def test_projection_units_carry_v2_fields():
    units = S.chunk_blocks([Block(HEADING, 1, "5 Parking"), Block(LIST, 1, "(a) Offices: one car space per 100 sqm."),
                            Block(LIST, 1, "(b) Hotels: one car space per two rooms.")]).units
    got = P.units(units)
    assert got[0]["parentId"] == units[0].parent_id != ""
    assert got[0]["lang"] == "en" and got[0]["script"] == "Latn"
    assert got[0]["clausePath"][-1].startswith("(a)")


def test_projection_units_v1_unchanged():
    chunks = C.chunk_blocks([Block(TEXT, 1, "Setbacks shall be as in the table below for all residential plots.")], {})
    got = P.units(chunks)
    assert got[0]["parentId"] is None and got[0]["quality"] is None


def test_struct_needs_the_projection(monkeypatch):
    from forge_ingest import pipeline

    monkeypatch.setenv("FORGE_STRUCT_V2", "1")
    monkeypatch.delenv("FORGE_INGEST_PROJECTION", raising=False)
    try:
        pipeline.require_projection_for_struct()
    except RuntimeError as e:
        assert "FORGE_INGEST_PROJECTION" in str(e)
    else:
        raise AssertionError("struct v2 without the projection must refuse")

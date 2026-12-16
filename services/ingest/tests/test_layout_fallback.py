"""Struct v2 layout fallback and no-text classification (plan ST2.06.05, gap E6).

S2.06 build (16 Dec 2026): 10 one-page zonal-plan maps had a clean text layer
(1,371-3,065 letters) but Docling returned 0 blocks, so the file had 0 units
and failed as a projection invariant. Under FORGE_STRUCT_V2=1 a text-layer
page where layout finds nothing keeps its page text; a file that still has 0
units fails with NoTextError naming the page routes (listed with a reason)."""
import pytest

from forge_ingest import pipeline as PL
from forge_ingest import struct_v2 as S
from forge_ingest.layout import TEXT, Block

MAP_TEXT = "LEGEND\n\nResidential  Commercial  Industrial  Recreational green\n\nZONE 6 DEHRADUN PROPOSED LAND USE PLAN 2025"


def test_empty_layout_page_keeps_page_text(monkeypatch):
    monkeypatch.setenv("FORGE_STRUCT_V2", "1")
    rec = [{"p": 1, "r": "keep", "why": "clean text layer"}, {"p": 2, "r": "keep", "why": "clean text layer"}]
    got = [Block(TEXT, 2, "Setbacks shall be as in the table below.")]
    out = PL.fill_empty_layout_pages([0, 1], got, {0: MAP_TEXT, 1: "Setbacks shall be as in the table below."}, rec)
    assert [b.page for b in out if b.page == 1], "page 1 had no layout block and must keep its text"
    assert any("Residential" in b.text for b in out if b.page == 1)
    assert [b for b in out if b.page == 2] == []  # only blocks for empty pages are returned; pages with layout blocks get none
    assert "page text used" in rec[0]["why"] and rec[1]["why"] == "clean text layer"


def test_no_fallback_for_pages_without_words(monkeypatch):
    monkeypatch.setenv("FORGE_STRUCT_V2", "1")
    rec = [{"p": 1, "r": "keep", "why": "clean text layer"}]
    assert PL.fill_empty_layout_pages([0], [], {0: "52 51 53\n\n50"}, rec) == []
    assert rec[0]["why"] == "clean text layer"


def test_fallback_off_without_struct_v2(monkeypatch):
    monkeypatch.delenv("FORGE_STRUCT_V2", raising=False)
    rec = [{"p": 1, "r": "keep", "why": "clean text layer"}]
    assert PL.fill_empty_layout_pages([0], [], {0: MAP_TEXT}, rec) == []


def test_zero_units_is_no_text_error_with_reason():
    pages = [{"p": 1, "r": "empty", "why": "no text and no image"}]
    with pytest.raises(S.NoTextError, match=r"0 units: 1 pages \(empty: 1\)"):
        S.require_units([], pages)
    S.require_units([object()], pages)  # any unit: fine

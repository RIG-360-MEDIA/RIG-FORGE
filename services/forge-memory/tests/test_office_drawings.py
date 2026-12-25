"""Counts, layers, sheet titles and scale of drawings; "can not tell" when the drawing does not really give them."""

from __future__ import annotations

import io

import pytest

ezdxf = pytest.importorskip("ezdxf")

from forge_memory.office.drawings import NotReadable, count, facts, look, open_dxf, said  # noqa: E402


def made(doors: int = 3, hidden: bool = False) -> object:
    doc = ezdxf.new("R2018", units=4)
    doc.layers.add("A-DOOR")
    leaf = doc.blocks.new("DOOR_900")
    leaf.add_line((0, 0), (900, 0))
    wing = doc.blocks.new("WING")
    wing.add_blockref("DOOR_900", (0, 0))
    space = doc.modelspace()
    for n in range(doors - 1):
        space.add_blockref("DOOR_900", (n * 1000, 0))
    space.add_blockref("WING", (0, 5000))
    space.add_blockref("WING", (0, 9000)) if False else None
    if hidden:
        anonymous = doc.blocks.new_anonymous_block()
        anonymous.add_line((0, 0), (1, 1))
        space.add_blockref(anonymous.name, (0, 0))
    title = doc.blocks.new("TITLE")
    title.add_attdef("DRG_NO", (0, 0))
    title.add_attdef("DRAWING_TITLE", (0, 10))
    title.add_attdef("SCALE", (0, 20))
    sheet = doc.layouts.new("A-101")
    sheet.add_blockref("TITLE", (0, 0)).add_auto_attribs({"DRG_NO": "AR-101", "DRAWING_TITLE": "Ground floor plan", "SCALE": "1:100"})
    return doc


def as_bytes(doc: object) -> bytes:
    out = io.StringIO()
    doc.write(out)
    return out.getvalue().encode("utf8")


def test_blocks_are_counted_with_the_ones_inside_blocks() -> None:
    found = facts(open_dxf(as_bytes(made(doors=3))))
    assert found["blocks"]["DOOR_900"] == 3 and count(found, "doors") == 3 and count(found, "window") is None
    assert "A-DOOR" in found["layers"] and found["units"] == "millimetres"


def test_sheet_titles_and_scale() -> None:
    assert facts(made())["sheets"] == [{"layout": "A-101", "number": "AR-101", "title": "Ground floor plan", "scale": "1:100"}]


def test_a_block_without_a_name_means_counts_can_not_be_told() -> None:
    found = facts(made(hidden=True))
    assert found["unnamed"] == 1 and count(found, "door") is None
    assert any("can not be told" in line for line in said(found))


def test_a_word_inside_another_is_no_match() -> None:
    doc = ezdxf.new()
    doc.blocks.new("ADDRESS_LABEL")
    doc.modelspace().add_blockref("ADDRESS_LABEL", (0, 0))
    assert count(facts(doc), "door") is None


def test_a_file_that_is_no_drawing_says_so() -> None:
    with pytest.raises(NotReadable):
        look("dxf", b"nothing at all")


def test_a_title_block_beside_the_plan_is_found() -> None:
    doc = ezdxf.new("R2018")
    title = doc.blocks.new("TB")
    title.add_attdef("TITLENAME", (0, 0))
    doc.modelspace().add_blockref("TB", (0, 0)).add_auto_attribs({"TITLENAME": "Roof plan"})
    assert facts(doc)["sheets"] == [{"layout": "Model", "title": "Roof plan"}]

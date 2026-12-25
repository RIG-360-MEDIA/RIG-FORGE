"""The printed number of a list item stays with its text, and nothing is added that the page does not print."""

import sys
from pathlib import Path
from types import SimpleNamespace as Some

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

layout = pytest.importorskip("forge_ingest.layout")


def item(orig: str, marker: str = "", text: str | None = None, label: str = "list_item"):
    return Some(label=label, orig=orig, marker=marker, text=orig if text is None else text, prov=[])


@pytest.mark.parametrize(("printed", "marker", "text"), [
    ("24. Height of buildings.—(1) The height", "24.", "Height of buildings.—(1) The height"),
    ("(1) No person shall build", "(1)", "No person shall build"),
    ("a) a sketch of the plot", "a)", "a sketch of the plot"),
    ("i. the owner", "i.", "the owner"),
    ("4.2.1 Side margins", "4.2.1", "Side margins"),
])
def test_the_printed_number_comes_back(printed, marker, text):
    assert layout.own_text(item(printed, marker, text)) == printed


@pytest.mark.parametrize(("printed", "marker"), [("• a tree", "•"), ("- a tree", "-"), ("\uf0b7 a tree", "\uf0b7")])
def test_bullets_and_dashes_stay_out(printed, marker):
    assert layout.own_text(item(printed, marker, "a tree")) == "a tree"


def test_a_number_that_the_page_does_not_print_is_not_added():
    assert layout.own_text(item("Height of buildings", "3.", "Height of buildings")) == "Height of buildings"
    assert layout.own_text(item("Height of buildings", "-")) == "Height of buildings"


def test_no_number_stands_twice():
    assert layout.own_text(item("24. Height of buildings", "24.")) == "24. Height of buildings"


@pytest.mark.parametrize("printed", ["(क) भूखण्ड का क्षेत्रफल", "(ख) सड़क की चौड़ाई", "२४. भवन की ऊँचाई", "(a) the plot"])
def test_letters_and_hindi_numbers_that_docling_leaves_in_the_text_stay(printed):
    assert layout.own_text(item(printed)) == printed


def test_the_blocks_of_a_paper_carry_the_numbers():
    parts = [(item("24. Height of buildings", "24.", "Height of buildings"), 0), (item("• a tree", "•", "a tree"), 0), (item("The end", label="text"), 0)]
    doc = Some(iterate_items=lambda: iter(parts), pages={})
    assert [(b.kind, b.text) for b in layout.blocks_from_doc(doc)] == [("list", "24. Height of buildings"), ("list", "a tree"), ("text", "The end")]


def test_words_from_the_boxes_of_a_repaired_font_win_and_get_no_second_number():
    doc = Some(iterate_items=lambda: iter([(item("24- Hkou", "24-", "Hkou"), 0)]), pages={})
    assert layout.blocks_from_doc(doc, None, lambda item, page, height: "24- भवन")[0].text == "24- भवन"

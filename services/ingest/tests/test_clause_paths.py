"""Clause path repair (plan ST2.06.01): numbering grammar (1, 1.1, 1.1(a),
(i)), ancestor reset at chapters, never empty (page/para fallback), never a
bare number when a title follows."""
import re

from forge_ingest import clause as K
from forge_ingest import struct_v2 as S
from forge_ingest.layout import HEADING, LIST, TEXT, Block

BARE = re.compile(r"^[\d.\s]+$")


def paths(blocks):
    return [u.clause_path for u in S.chunk_blocks(blocks).units if u.kind == "text"]


def test_marker_grammar():
    assert K.parse_marker("CHAPTER 3 General Building Requirements").kind == "chapter"
    m = K.parse_marker("3.2.4 Setbacks for residential plots")
    assert (m.kind, m.key, m.title) == ("number", "3.2.4", "Setbacks for residential plots")
    assert K.parse_marker("Regulation 34. Parking").key == "34"
    assert K.parse_marker("(a) Front setback").kind == "alpha"
    assert K.parse_marker("(ii) where the road is wider").kind == "roman"
    assert K.parse_marker("(2) Height of building").kind == "paren_num"
    assert K.parse_marker("नियम 5.1 भवन की ऊँचाई").key == "5.1"
    assert K.parse_marker("The building shall be set back") is None


def test_i_after_h_is_a_letter_not_a_roman_numeral():
    st = K.ClauseStack()
    st.push(K.parse_marker("3.1 Uses"))
    st.push(K.parse_marker("(h) Hotels"))
    st.push(K.parse_marker("(i) Hospitals"))
    assert [l.split()[0] for l in st.path()] == ["3.1", "(i)"]
    st2 = K.ClauseStack()
    st2.push(K.parse_marker("3.1 Uses"))
    st2.push(K.parse_marker("(a) Residential"))
    st2.push(K.parse_marker("(i) plotted"))
    assert [l.split()[0] for l in st2.path()] == ["3.1", "(a)", "(i)"]


def test_wrong_ancestor_popped_when_numbering_moves_on():
    st = K.ClauseStack()
    for t in ("CHAPTER 3 Setbacks", "3 General", "3.2 Residential", "4.1 Parking spaces"):
        st.push(K.parse_marker(t))
    # 4.1 is not under 3 or 3.2
    assert [l.split()[0] for l in st.path()] == ["CHAPTER", "4.1"]
    assert st.ids() == "ch3/4.1"


def test_chapter_resets_the_stack():
    st = K.ClauseStack()
    for t in ("CHAPTER 2 Definitions", "2.1 Terms", "(a) Building", "CHAPTER 3 Setbacks"):
        st.push(K.parse_marker(t))
    assert st.ids() == "ch3"


def test_ids_form():
    st = K.ClauseStack()
    for t in ("CHAPTER 3 Setbacks", "34 Parking", "(2) Visitors"):
        st.push(K.parse_marker(t))
    assert st.ids() == "ch3/34/(2)"


FIXTURES = [
    # (blocks, expected leaf label start) - synthetic cases of the 4 defect kinds
    ([Block(HEADING, 1, "3.2"), Block(TEXT, 1, "Setbacks for plots up to 300 square metres shall be as in Table 5 below.")], "3.2 Setbacks for plots up to 300 square"),
    ([Block(HEADING, 1, "CHAPTER 4"), Block(TEXT, 1, "General building requirements apply to every building in the planning area.")], "CHAPTER 4"),
    ([Block(TEXT, 2, "Every application shall be accompanied by the documents listed in the schedule here.")], "page:2/para:1"),
    ([Block(HEADING, 1, "5 Parking"), Block(LIST, 1, "(a) one car space for every 100 square metres of floor area in offices"),
      Block(LIST, 1, "(b) one car space for every two dwelling units in group housing schemes")], "(b) one car space for every two dwelling"),
    ([Block(HEADING, 1, "6.1 Height"), Block(TEXT, 1, "6.1.2 The height of a building shall not exceed 1.5 times the road width plus front setback.")],
     "6.1.2 The height of a building shall not"),
]


def test_fixture_paths():
    ok = 0
    for blocks, want in FIXTURES:
        got = paths(blocks)
        assert got, blocks
        ok += all(p and p[-1].startswith(want) for p in got[-1:])
    assert ok / len(FIXTURES) >= 0.95


def test_never_empty_and_never_bare_when_text_follows():
    blocks = [Block(TEXT, 1, "Preamble text of the notification that has no clause number anywhere in it at all."),
              Block(HEADING, 2, "7"), Block(TEXT, 2, "Fire safety requirements shall follow Part 4 of the National Building Code."),
              Block(HEADING, 3, "7.1"), Block(HEADING, 3, "Exits"), Block(TEXT, 3, "Every floor shall have at least two exits placed apart.")]
    ps = paths(blocks)
    assert all(ps), ps
    assert not any(BARE.match(p[-1]) for p in ps), ps
    assert ps[0] == ["page:1/para:1"]
    assert ps[-1][-1] == "7.1 Exits"


def test_bare_share_counted_in_stats():
    res = S.chunk_blocks([Block(HEADING, 1, "3.2"), Block(TEXT, 1, "Setbacks for plots up to 300 square metres shall be as in Table 5 below.")])
    st = S.stats(res.units, res.tables)
    assert st["clause_empty"] == 0
    assert st["clause_bare"] == 0

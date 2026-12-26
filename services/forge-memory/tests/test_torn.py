"""Tables that run over a page turn: the later half gets its title and headings back, and two different tables are never made one."""

from forge_memory.read.leads import lines_on_top, on_top, words_above
from forge_memory.read.save import with_leads
from forge_memory.search.torn import Piece, joined, whole

FIRST = ("Table-17 Minimum Setbacks and height permissible\n| S No | Plot Size (in Sq.m) | Parking provision | Height | Road width | Front | Other sides |\n|---|---|---|---|---|---|---|\n"
         "| 6 | 500 - 750 | Stilt floor | 15 | Above 12m | 4 | 3 |\n| 7 | 750 - 1000 | Stilt + one | 12 | All type of roads | 3 | 3 |")
LATER = ("\n|  |  | basement floor | 15 | Up to 12m | 3 | 3.5 |\n|---|---|---|---|---|---|---|\n|  |  |  |  | Above 12m | 4 |  |\n"
         "| 8 | 1000 - 1500 | Stilt + 2 basement floors | 18** | Above 12m & up to 18m | 3.5 | 5.0 |")


def test_the_later_half_gets_title_headings_and_the_cell_that_began_before():
    body = joined(FIRST, LATER)
    assert body.startswith("Table-17 Minimum Setbacks")
    assert "| 7 | 750 - 1000 | basement floor | 15 | Up to 12m | 3 | 3.5 |" in body
    assert "| 8 | 1000 - 1500 | Stilt + 2 basement floors | 18** | Above 12m & up to 18m | 3.5 | 5.0 |" in body
    assert body.count("---|---") == 3 and "500 - 750" not in body


def test_headings_printed_again_are_not_told_twice():
    body = joined("Table 3\n| Use | Area |\n|---|---|\n| Shop | 10 |", "| Use | Area |\n|---|---|\n| School | 20 |")
    assert body.count("| Use | Area |") == 1 and "| School | 20 |" in body


def test_another_table_is_never_joined():
    one = "Table 3\n| No | Use | Area |\n|---|---|---|\n| 1 | Shop | 10 |\n| 2 | School | 20 |"
    assert joined(one, "| No | Zone | Height |\n|---|---|---|\n| 1 | Core | 12 |") is None  # headings of its own
    assert joined(one, "| 1 | Core | 12 |\n|---|---|---|\n| 2 | Rest | 15 |") is None  # it counts from the start again
    assert joined(one, "| 3 | Core |\n|---|---|\n| 4 | Rest |") is None  # another number of columns
    assert joined(one, "Table 4\n| 3 | Core | 12 |\n|---|---|---|\n| 4 | Rest | 15 |") is None  # a title of its own
    assert joined(f"{one}\nNote: roads as above.", "| 3 | Core | 12 |\n|---|---|---|\n| 4 | Rest | 15 |") is None  # words closed the first one


def test_rows_without_numbers_go_on_only_when_their_columns_hold_the_same_kind_of_thing():
    one = "| Height | Road | Open space |\n|---|---|---|\n| 24 | 12 | 8 |\n| 36 | 18 | 10 |"
    assert "| Height | Road | Open space |" in joined(one, "| 48 | 24 | 12 |\n|---|---|---|\n| 60 | 30 | 14 |")
    assert joined(one, "| Hall | School 5 | none |\n|---|---|---|\n| Shop | 2 | none |") is None


def test_a_run_over_three_pages_and_a_stranger_behind_it():
    third = "| 9 | Above 1500 |  | 24 | 12mt and above | 7.0 | 7.0 |\n|---|---|---|---|---|---|---|"
    run = [Piece(1, -1, 7, 7, FIRST), Piece(2, 0, 8, 8, LATER), Piece(3, 1, 9, 9, third), Piece(4, 2, 9, 9, "| Use | Area |\n|---|---|\n| Shop | 10 |")]
    body, page, others = whole(run, 2)
    assert body and page == 7 and others == [1, 3]
    body, page, others = whole(run, 3)
    assert "| S No | Plot Size (in Sq.m) |" in body and page == 7 and others == [1, 2]
    assert whole(run, 1)[0] is None and whole(run, 4) == (None, 9, [])


def test_a_table_two_pages_further_is_another_one():
    assert whole([Piece(1, 0, 7, 7, FIRST), Piece(2, 1, 10, 10, LATER)], 2) == (None, 10, [])


def test_a_search_entry_of_the_later_half_has_the_headings_also_past_the_line_on_top_of_the_page():
    top = "PUNJAB GOVT. GAZ., SEPTEMBER {}, 2021"
    rows = [(1, "clause", "", top.format(10), "en", 6), (2, "table", "", FIRST, "en", 7), (3, "clause", "", top.format(11), "en", 8), (4, "table", "", LATER, "en", 8),
            (5, "clause", "", top.format(12), "en", 9), (6, "clause", "", "Every shop needs a door.", "en", 9), (7, "table", "", "| 9 | x | y | 3 | z | 7 | 7 |\n|---|---|---|---|---|---|---|", "en", 9)]
    got = {row[0]: row[3] for row in with_leads(rows)}
    assert "| S No | Plot Size (in Sq.m) |" in got[4] and "Table-17" in got[4]
    assert "Plot Size" not in got[7], "a sentence stands between them"


def test_a_line_on_top_is_one_that_comes_back_and_never_the_name_of_a_table():
    known = lines_on_top(["GAZETTE, 1 MAY 2020", "GAZETTE, 2 MAY 2020", "GAZETTE, 3 MAY 2020", "Table 1", "Table 2", "Table 3", "Residential plots"])
    assert on_top("GAZETTE, 9 MAY 2020", known) and not on_top("Table 4", known) and not on_top("Residential plots", known)


def test_the_label_of_a_paper_is_read_from_its_entries():
    from forge_memory.read.entries_again import label_in, labels_of
    assert label_in("Punjab | Rules, 2021 | 2021-08-31 | PART II\nEvery shop.", "PART II", "Every shop.") == "Punjab | Rules, 2021 | 2021-08-31"
    assert label_in("Punjab | Rules, 2021\nEvery shop.", "", "Every shop.") == "Punjab | Rules, 2021"
    assert label_in("Punjab | Rules, 2021 | PART I\nEvery shop.", "PART II", "Every shop.") is None and label_in("other words", "", "Every shop.") is None
    rows = [("A | one\nx", "", "x", 1), ("A | one | H\ny", "H", "y", 2), ("A | two\nz", "", "z", 5)]
    assert labels_of(rows) == {1: "A | one", 5: "A | two"} and labels_of([("A | one\nx", "", "x", 3)]) == {1: "A | one", 3: "A | one"}


NORMS = """53. Size of plots.- (1) Residential :-
(i) Each plot shall have a minimum size as given below:-
(ii) the norms for small houses shall be as provided in Appendix-J.
(3) Other land uses: as decided by the Authority.
(i) Assembly Halls: 3 square meters for each seat, with fixed seats, on the basis of the seating capacity of the building.
(ii) Cinema Halls with one screen: The norms shall be as under :-"""
PASSAGE = [56.6, 369.4, 549.1, 761.6]


def test_a_table_in_the_middle_of_a_passage_is_named_by_the_line_above_it():
    inside, under, over = [55.9, 597.2, 546.4, 693.7], [55.8, 169.9, 546.2, 358.2], [55.8, 770.0, 546.2, 800.0]
    assert words_above(NORMS, PASSAGE, inside).endswith("as given below:-") and words_above(NORMS, PASSAGE, under) == NORMS and words_above(NORMS, PASSAGE, over) == ""
    assert words_above("Every shop needs a door.\nAnd a window.", PASSAGE, inside) == "" and words_above(NORMS, None, inside) == NORMS
    rows = [(1, "clause", "Rule 53", NORMS, "en", 70, [PASSAGE]), (2, "table", "Rule 53", "| Detached building | above 225 |", "en", 70, [inside]), (3, "table", "Rule 53", "| Cinema | 2000 |", "en", 70, [under])]
    got = {row[0]: row[2] for row in with_leads(rows)}
    assert "as given below" in got[2] and "Cinema" not in got[2] and "Cinema Halls" in got[3]


def test_each_definition_of_a_list_has_its_own_search_entry():
    from forge_memory.read.leads import definitions
    from forge_memory.read.save import _entries
    body = """(lxvi) "Ground Coverage" means the ground area covered by a building including
cantilevered portion on any floor;
(lxviii) " habitable room" means a room having area of not less than 9.0 square meters, width 2.4 meters (min.);
(lxx)"""
    assert [words[:8] for words in definitions(body)] == ["(lxvi) \"", "(lxviii)"] and "cantilevered" in definitions(body)[0]
    assert definitions("(1) The front setback shall be 3 m.\n(2) The rear setback shall be 2 m, that is all there is to say.") == []
    entries = list(_entries((5, "clause", "2. Definitions", body, "en", 7), {1: "Odisha | Rules, 2020"}))
    assert [entry[1] for entry in entries] == ["text", "row", "row"] and entries[2][2].startswith("Odisha | Rules, 2020 | 2. Definitions\n(lxviii)")
    assert definitions("(१) कृषि से अभिप्रेत है खेती, बागवानी और पशुपालन का काम करना\n(क) भवन से अभिप्रेत है कोई संरचना जो रहने के काम में आती हो") != []

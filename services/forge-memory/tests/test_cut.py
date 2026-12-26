"""Cutting a paper into pieces: by clause and by table, always with the page, and with nothing lost."""

from __future__ import annotations

import pytest

pytest.importorskip("forge_ingest")

from forge_ingest.layout import HEADING, LIST, TABLE, TEXT, Block, Table  # noqa: E402

from forge_memory.read.cut import MAX_CHARS, cut, cut_rows_from_body, keep_lost_text  # noqa: E402


def text(page: int, words: str, kind: str = TEXT) -> Block:
    return Block(kind, page, words, (50.0, 100.0, 500.0, 120.0))


def by_key(pieces, key):
    return [p for p in pieces if p.clause_key == key]


def test_each_numbered_clause_is_one_piece_and_knows_its_parents():
    pieces = cut([
        text(3, "CHAPTER IV SETBACKS", HEADING),
        text(3, "5. General", HEADING),
        text(3, "Every plot shall have open space."),
        text(3, "5.1 Front setback The front setback shall be 3 m."),
        text(4, "5.1.1 For corner plots both sides count as front."),
        text(4, "5.2 Side setback The side setback shall be 1.5 m."),
    ])
    assert [p.clause_key for p in pieces] == ["5", "5.1", "5.1.1", "5.2"]
    corner = by_key(pieces, "5.1.1")[0]
    assert corner.pages == [4]
    assert "CHAPTER IV" in corner.heading and "5.1" in corner.heading
    assert pieces[corner.parent].clause_key == "5.1"
    assert "3 m" not in corner.body


def test_small_points_stay_with_their_clause():
    pieces = cut([
        text(1, "7.3 Exits shall be as follows:"), text(1, "(a) two stairs", LIST), text(1, "(b) one ramp", LIST), text(2, "(i) with rails", LIST),
    ])
    assert len(pieces) == 1
    assert pieces[0].pages == [1, 2]
    assert all(w in pieces[0].body for w in ("two stairs", "one ramp", "with rails"))


def test_a_long_clause_is_split_at_points_and_every_part_names_the_clause():
    points = [text(1 + n // 10, f"({n}) " + "words of this point go on " * 6, LIST) for n in range(40)]
    pieces = cut([text(1, "9.1 Parking The need is:"), *points])
    assert len(pieces) > 2
    assert all(p.clause_key == "9.1" and len(p.body) <= MAX_CHARS for p in pieces)
    assert all("9.1 Parking" in p.heading for p in pieces)
    whole = " ".join(p.body for p in pieces)
    assert all(f"({n}) words" in whole for n in range(40))


@pytest.mark.parametrize("line", ["3.5 m wide road", "4.50 metres", "2.5 times the width", "1.20 FAR", "12.5% of the area", "2.0", "7.5 kg"])
def test_a_measure_at_the_start_of_a_line_is_not_a_clause(line):
    pieces = cut([text(1, "5.2 Roads shall be at least"), text(1, line)])
    assert [p.clause_key for p in pieces] == ["5.2"]


def test_a_year_or_page_number_is_not_a_clause():
    pieces = cut([text(1, "5.2 Roads as in the Act of"), text(1, "2014. The rule applies"), text(1, "5.3 Lanes are narrow")])
    assert [p.clause_key for p in pieces] == ["5.2", "5.3"]


@pytest.mark.parametrize(("line", "key"), [
    ("Rule 12. Lifts Every building", "12"), ("Regulation 7 - Fees The fee", "7"), ("५.२ सेटबैक सामने का सेटबैक", "5.2"), ("नियम 8. पार्किंग", "8"),
    ("Clause 4.3: Height The height", "4.3"), ("14-A. Rain water Every plot", "14.a"), ("6.2.1. Stairs", "6.2.1"),
])
def test_other_ways_to_write_a_clause(line, key):
    assert cut([text(1, line, HEADING), text(1, "is as follows")])[-1].clause_key == key


def table(page: int, rows: int, caption: str = "Table 7: Setbacks") -> Block:
    grid = [["Plot area", "Front (m)"]] + [[f"{n * 100} to {n * 100 + 99}", f"{n}.5"] for n in range(1, rows + 1)]
    return Block(TABLE, page, "", (50.0, 100.0, 500.0, 400.0), 0, Table(page, page, grid, 1, 2, caption, 1, [(page, (50.0, 100.0, 500.0, 400.0))]))


def test_a_table_is_one_piece_with_its_rows_in_words():
    pieces = cut([text(1, "5.4 Setbacks shall follow the table"), table(2, 5)])
    found = pieces[-1]
    assert found.kind == "table" and found.pages == [2] and found.clause_key == "5.4"
    assert len(found.rows) == 5
    assert found.rows[1].words == "Table 7: Setbacks: Plot area = 200 to 299; Front (m) = 2.5"
    assert found.table.header_rows == 1


def test_a_big_table_is_split_with_its_headings_on_every_part():
    pieces = [p for p in cut([table(1, 200)]) if p.kind == "table"]
    assert len(pieces) > 1
    assert all("Plot area" in p.body.splitlines()[1] for p in pieces)
    assert sum(len(p.rows) for p in pieces) == 200


def test_words_that_got_lost_on_the_way_are_kept_as_a_piece_of_their_page():
    pieces = cut([text(1, "5.1 Front setback is 3 m wide for every plot in the town")])
    pages = {1: "5.1 Front setback is 3 m wide for every plot in the town", 2: "The words of the second page never became a block at all here"}
    done, share = keep_lost_text(pieces, pages)
    assert share[1] > 0.95 and share[2] == 0
    extra = done[-1]
    assert extra.kind == "page" and extra.pages == [2] and "never became a block" in extra.body


def test_a_page_with_nothing_on_it_is_fine():
    done, share = keep_lost_text([], {1: "", 2: "  \n 14 "})
    assert done == [] and share == {1: 1.0, 2: 1.0}


def test_parents_always_come_first_and_order_is_kept():
    pieces = cut([text(1, "5.1 A one"), table(1, 3), text(2, "5.1.2 B two"), text(2, "6. Next", HEADING), text(2, "6.1 C three")])
    for number, piece in enumerate(pieces):
        assert piece.parent is None or piece.parent < number
    assert [p.pages[0] for p in pieces] == sorted(p.pages[0] for p in pieces)


def keys(*lines: str, kind: str = LIST) -> list[str | None]:
    return [p.clause_key for p in cut([text(1 + n // 8, line, kind) for n, line in enumerate(lines)])]


def test_a_list_inside_a_rule_starts_no_rules():
    assert keys("1. Short title.—These rules may be called the Sample Rules", "2. Definitions.—In these rules", "3. Papers.—With the form come", "1. a plan", "2. a deed",
                "3. a receipt", "4. a photo", "4. Fees.—The fee is paid first", "5. Refusal.—The office may refuse") == ["1", "2", "3", "4", "5"]


def test_the_table_of_contents_does_not_take_the_numbers_away_from_the_rules():
    titles = ["Short title and extent", "Definitions of words", "Setbacks of buildings", "Height of buildings"]
    pieces = cut([text(1, f"{n}. {t}", LIST) for n, t in enumerate(titles, 1)] + [text(2, f"{n}. {t}.—(1) The words of rule {n} stand here", LIST) for n, t in enumerate(titles, 1)])
    assert [(p.clause_key, p.pages) for p in pieces] == [(None, [1]), ("1", [2]), ("2", [2]), ("3", [2]), ("4", [2])]


def test_lost_rules_do_not_end_the_run():
    assert keys("44. Fund.—(1) There shall be", "45. Rates.—(1) The rates", "56. Land.—(1) The land", "57. Appeal.—(1) Any person", "58. Rules.—(1) The State")[-3:] == ["56", "57", "58"]


def test_a_rule_with_a_letter_follows_its_number():
    assert keys("18. Permit.—The permit", "19. Use.—The use", "19A. Change.—A change", "20. End.—At the end") == ["18", "19", "19.a", "20"]


def test_the_points_of_a_form_behind_the_rules_are_no_rules():
    rules = [f"{n}. Title of rule {n}.—The words" for n in range(1, 13)]
    assert keys(*rules, "FORM A for the owner", "1. Name", "2. Address", "3. Plot")[-1] in (None, "12")


def test_a_row_in_the_place_of_the_titles_is_a_row():
    # Jaipur 2025, Table 1: the titles stand at the foot of the page before
    body = "\n| 1.(i) | up to 90 sq m | 10.0 |\n|---|---|---|\n| (iv) | 225 to 500 sq m | 12.5 |"
    assert cut_rows_from_body(body) == ["1.(i); up to 90 sq m; 10.0", "(iv); 225 to 500 sq m; 12.5"]


def test_real_titles_and_numbered_columns_stay_titles():
    assert cut_rows_from_body("\n| S.No | Plot | Height |\n|---|---|---|\n| 1 | 90 sq m | 10 |") == ["S.No = 1; Plot = 90 sq m; Height = 10"]
    assert cut_rows_from_body("\n| (1) | (2) | (3) |\n|---|---|---|\n| 12 | parks | 5 % |") == ["(1) = 12; (2) = parks; (3) = 5 %"]
    assert cut_rows_from_body("\n| A | B |\n|---|---|\n| 1 | 2 |") == ["A = 1; B = 2"]

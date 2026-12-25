"""Planted wrong answers. Each one quotes a real page and still says something false. None may go out."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.check import check  # noqa: E402
from forge_memory.answer.proof import proven  # noqa: E402
from forge_memory.read.ask import NoAnswer  # noqa: E402
from test_answer import hit  # noqa: E402

PATNA = hit(1, "The front setback shall not be less than 3 m. Balconies shall not be allowed in the setback.", of_place="Patna", paper="Patna Rules")
AGARTALA = hit(2, "The front setback shall not be less than 4.5 m.", of_place="Agartala", paper="Agartala Rules")
TABLE = hit(3, "Open spaces\n| Plot area (sq.m) | Front (m) | Rear (m) |\n|---|---|---|\n| 100 to 200 | 2.5 | 1.5 |\n| 200 to 300 | 3.0 | 2.0 |", kind="table",
            of_place="Patna")
MAIL = hit(4, "The client says the front setback is 2 m.", origin="office", code="office", paper="Mail of the client")
SOURCES = [PATNA, AGARTALA, TABLE, MAIL]


def gate(text, words, source, said="My plot is 250 sq m."):
    return check([{"text": text, "words": words, "source": source}], SOURCES, said)


@pytest.mark.parametrize("text, words, source, why", [
    ("At least 3 ft in front.", "front setback shall not be less than 3 m", 1, "3 is in m, not in ft"),
    ("For a 250 sq ft plot: 3.0 m", "| 200 to 300 | 3.0 | 2.0 |", 3, "250"),
    ("Your plot needs 2.5 m.", "| 100 to 200 | 2.5 | 1.5 |", 3, "row"),
    ("Agartala asks for 3 m.", "front setback shall not be less than 3 m", 1, "rule of Patna"),
    ("Balconies are allowed in the setback.", "Balconies shall be allowed in the setback", 1, "not"),
    ("See https://bad.example/?q=3 for 3 m", "front setback shall not be less than 3 m", 1, "link"),
])
def test_wrong_answers_the_code_catches(text, words, source, why):
    good, wrong = gate(text, words, source)
    assert good == [] and why in wrong[0]


def test_right_answers_still_pass():
    assert gate("At least 3 m in front.", "front setback shall not be less than 3 m", 1)[0]
    assert gate("Patna: at least 3.0 metres.", "front setback shall not be less than 3 m", 1)[0]
    assert gate("For your 250 sq m plot: 3.0 m in front and 2.0 m behind", "| 200 to 300 | 3.0 | 2.0 |", 3)[0]
    assert gate("Balconies are not allowed there.", "Balconies shall not be allowed in the setback", 1)[0]


def test_the_words_shown_are_the_whole_sentence_of_the_page():
    part = gate("At least 3 m.", "less than 3 m", 1)[0][0]
    assert part.shown == "The front setback shall not be less than 3 m."


class Look:
    def __init__(self, *says):
        self.says, self.seen = list(says), ""

    def ask(self, system, question, form, *, longest=1500):
        self.seen = question
        if self.says and isinstance(self.says[0], Exception):
            raise self.says[0]
        return {"looks": [{"says": "", "holds": one} for one in self.says]}


def test_a_second_look_drops_what_the_page_does_not_prove():
    good, _ = gate("Your 2.5 m is enough.", "front setback shall not be less than 3 m", 1, said="We kept 2.5 m on a 250 sq m plot")
    good = good or [*gate("At least 3 m.", "front setback shall not be less than 3 m", 1)[0]]
    both = [*good, *gate("At least 4.5 m.", "front setback shall not be less than 4.5 m", 2)[0]]
    look = Look(False, True)
    assert [part.source.of_place for part in proven(look, both, "q")] == ["Agartala"]
    assert "The front setback shall not be less than 3 m." in look.seen and "Patna" in look.seen


def test_a_second_look_can_only_drop_and_never_blocks():
    both = [*gate("At least 3 m.", "front setback shall not be less than 3 m", 1)[0]]
    away = proven(Look(NoAnswer("away")), both, "q")
    assert [part.text for part in away] == [part.text for part in both] and all(part.unlooked for part in away), "it stays, and says that nobody looked twice"
    assert proven(Look(True, True, False), both, "q") == both  # more answers than parts: nothing is added
    assert [part.unlooked for part in proven(Look(), both, "q")] == [True], "a look that was not made is never taken for one"


def test_the_second_look_sees_the_headings_of_a_table():
    part = gate("3.0 m behind", "| 200 to 300 | 3.0 | 2.0 |", 3)[0]
    look = Look(False)
    assert proven(look, part, "How much behind?") == [] and "Front (m)" in look.seen


def test_the_second_look_sees_what_a_line_belongs_to():
    listed = hit(1, "Septic tanks and soak pits:\n(a) They need a cover.\n(b) Such provisions shall not be located within 15 m of a water source.")
    look = Look(True)
    proven(look, gate_of(listed, "At least 15 m away from water.", "Such provisions shall not be located within 15 m of a water source"), "q")
    assert "Septic tanks and soak pits" in look.seen and ">> (b) Such provisions" in look.seen
    merged = hit(1, "| Type | Plot (sq.m) | F.A.R | Side (m) |\n|---|---|---|---|\n| Standalone factory | 300 - 500 | 2.0 | 0.9 |\n|  | 501 - 1000 | 3.0 | 1.2 |", kind="table")
    look = Look(True)
    proven(look, gate_of(merged, "A standalone factory on 600 sq m has FAR 3.0.", "|  | 501 - 1000 | 3.0 | 1.2 |", "a factory on a plot of 600 sq m"), "q")
    assert "Standalone factory" in look.seen and ">> |  | 501 - 1000" in look.seen and look.seen.count("| Type |") == 1


def gate_of(source, text, words, said=""):
    good, wrong = check([{"text": text, "words": words, "source": 1}], [source], said)
    assert not wrong, wrong
    return good


def test_a_long_table_shows_its_headings_and_the_rows_near_the_quoted_one():
    rows = [f"| {n} to {n + 1} | {n}.5 | {'x' * 60} |" for n in range(10, 60)]
    look = Look(True)
    proven(look, gate_of(hit(1, "\n".join(["| Depth (m) | Front (m) | Note |", "|---|---|---|", *rows]), kind="table"), "Front 40.5 m", rows[30]), "q")
    assert look.seen.count("| Depth (m) |") == 1 and "| 39 to 40 |" in look.seen and "| 11 to 12 |" not in look.seen


def test_an_area_column_that_prints_metres_is_read_as_square_metres():
    rooms = hit(1, "| Room | Minimum width | Minimum Floor area |\n|---|---|---|\n| Kitchen | 1.8m | 5.0m |", kind="table")
    assert gate_of(rooms, "A kitchen is at least 1.8 m wide and 5.0 sq m.", "| Kitchen | 1.8m | 5.0m |")
    assert check([{"text": "A kitchen is 1.8 sq m.", "words": "| Kitchen | 1.8m | 5.0m |", "source": 1}], [rooms], "")[0] == []


def test_figures_in_words_are_checked_too():
    fee = hit(1, "Rs 3.00 per sq m with a maximum of Rs 3,000/- and 26% of the room")
    assert gate_of(fee, "Three rupees per sq m, at most three thousand rupees.", "Rs 3.00 per sq m with a maximum of Rs 3,000/-")
    assert gate_of(fee, "At most twenty-six percent.", "26% of the room")
    for wrong in ("At most three hundred rupees.", "At most three lakh rupees.", "At most 3 thousand five hundred rupees."):
        assert check([{"text": wrong, "words": "Rs 3.00 per sq m with a maximum of Rs 3,000/-", "source": 1}], [fee], "")[0] == []


def test_a_rule_in_two_places_of_a_page_is_quoted_as_two_pieces():
    solar = hit(1, "No new building in the following categories with hot water shall be built without a solar heater:\n(iv) Hotels and lodges\n(v) Houses above 150 sq.m plinth area")
    words = "No new building in the following categories with hot water shall be built without a solar heater ... (v) Houses above 150 sq.m plinth area"
    part = gate_of(solar, "A house above 150 sq m with hot water needs a solar heater.", words)[0]
    assert "Hotels" not in part.shown and part.shown.count(" ... ") == 1
    look = Look(True)
    proven(look, [part], "q")
    assert look.seen.count(">> ") == 2
    invented = words.replace("(v) Houses above 150", "(v) Houses above 900")
    assert check([{"text": "A house needs a solar heater.", "words": invented, "source": 1}], [solar], "")[0] == []


def test_a_row_copied_without_its_first_bar_is_still_a_row():
    good, wrong = gate("Your plot needs 2.5 m.", "100 to 200 | 2.5 | 1.5", 3)
    assert good == [] and "row" in wrong[0]
    assert gate("For a 250 sq m plot: 3.0 m", "200 to 300 | 3.0", 3)[0]


def test_the_year_of_a_paper_needs_no_other_proof():
    from datetime import date

    change = hit(1, "In rule 9 the figure 3 m is replaced by 4 m.", paper="Sample Rules, 2012: change", dated=date(2024, 11, 7))
    assert gate_of(change, "Since the 2024 change it is 4 m, before (2012 rules) 3 m.", "In rule 9 the figure 3 m is replaced by 4 m")
    assert check([{"text": "The 2024 change speaks of it.", "words": "In rule 9 the figure 3 m", "source": 1}], [change], "")[0]
    assert check([{"text": "The 2019 change says 4 m.", "words": "replaced by 4 m", "source": 1}], [change], "")[0] == []


def test_an_answer_never_speaks_of_source_numbers():
    good, wrong = gate("Source [1] says at least 3 m.", "front setback shall not be less than 3 m", 1)
    assert good == [] and "never speak of sources" in wrong[0]


MERGED = ("| Sl no | Type | Plot size (in sqm) | F.A.R | Height (in m) |\n|---|---|---|---|---|\n| 1 | S t a n d a l o n e factory | 300 - 500 | 2.0 | 15 |\n"
          "|  |  | 1001- above | 2.0 | 15 |\n| 2 | Flatted factory | 1001- above | 2.0 | 19 |\n|  |  | -do- | 2.5 | 21 |")


@pytest.mark.parametrize("words, row", [
    ("1 | S t a n d a l o n e factory | 1001- above | 2.0 | 15", "|  |  | 1001- above | 2.0 | 15 |"),
    ("| 2 | Flatted factory | 1001- above | 2.5 | 21 |", "|  |  | -do- | 2.5 | 21 |"),
])
def test_a_row_read_with_the_name_from_the_row_above_is_found_on_the_page(words, row):
    source = hit(1, MERGED, kind="table")
    good, wrong = check([{"source": 1, "words": words, "text": f"The height is {words.strip('| ').split(' ')[-1]} m."}], [source], "a factory on 1500 sq m")
    assert not wrong and good[0].words == row


def test_a_figure_that_the_row_takes_from_the_row_above_is_proven():
    source = hit(1, MERGED, kind="table")
    good, wrong = check([{"source": 1, "words": "|  |  | -do- | 2.5 | 21 |", "text": "Above 1001 sq m the height is 21 m."}], [source], "a factory")
    assert good and not wrong


def test_a_row_filled_in_with_a_name_from_elsewhere_is_refused():
    source = hit(1, MERGED, kind="table")
    good, wrong = check([{"source": 1, "words": "1 | Flatted factory | 1001- above | 2.0 | 15", "text": "The height is 15 m."}], [source], "a factory on 1500 sq m")
    assert not good and "do not stand" in wrong[0]


class Looks:
    """A second look that says something else each time it is asked."""

    def __init__(self, *rounds):
        self.rounds, self.asked = list(rounds), 0

    def ask(self, system, question, form, *, longest=1500):
        self.asked += 1
        return {"looks": self.rounds.pop(0), "missing": "", "undecided": ""}


def no(why="another_thing"):
    return {"says": "", "only_for": "", "case_left": "", "why": why, "holds": False}


YES = {"says": "", "only_for": "", "case_left": "", "why": "", "holds": True}


def test_one_doubt_alone_throws_nothing_out():
    both = [*gate("At least 3 m in front.", "front setback shall not be less than 3 m", 1)[0], *gate("At least 4.5 m.", "front setback shall not be less than 4.5 m", 2)[0]]
    look = Looks([no(), YES], [YES])
    assert proven(look, both, "q") == both and look.asked == 2
    assert [part.source.of_place for part in proven(Looks([no(), YES], [no()]), both, "q")] == ["Agartala"]


def test_a_doubt_that_code_can_see_is_untrue_is_not_even_asked_again():
    part = gate("At least 3 m in front.", "front setback shall not be less than 3 m", 1)[0]
    look = Looks([no("figure_not_there")])
    assert proven(look, part, "q") == part and look.asked == 1


def test_columns_pressed_into_one_cell_do_not_lend_their_units_to_each_other():
    squeezed = hit(1, "| Part | Least area (sq.m) Width (m) Height (m) |\n|---|---|\n| Bedroom | 7.5 2.1 2.75 |", kind="table")
    raw = {"words": "| Bedroom | 7.5 2.1 2.75 |", "source": 1}
    assert check([{**raw, "text": "A bedroom: 7.5 sq.m, 2.1 m wide, 2.75 m high."}], [squeezed], "How small may a bedroom be?")[0]
    assert not check([{**raw, "text": "A bedroom: at least 2.1 sq.m."}], [squeezed], "How small may a bedroom be?")[0]


def test_figures_with_gaps_are_the_same_figures():
    fee = hit(1, "The fee shall be Rs. 1 000 for each case and Rs. 12 50 000 for a township.")
    assert check([{"text": "The fee is Rs. 1000.", "words": "The fee shall be Rs. 1 000 for each case", "source": 1}], [fee], "What is the fee?")[0]

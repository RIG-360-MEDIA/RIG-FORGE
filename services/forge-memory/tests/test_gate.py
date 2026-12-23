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
        return {"holds": self.says}


def test_a_second_look_drops_what_the_page_does_not_prove():
    good, _ = gate("Your 2.5 m is enough.", "front setback shall not be less than 3 m", 1, said="We kept 2.5 m on a 250 sq m plot")
    good = good or [*gate("At least 3 m.", "front setback shall not be less than 3 m", 1)[0]]
    both = [*good, *gate("At least 4.5 m.", "front setback shall not be less than 4.5 m", 2)[0]]
    look = Look(False, True)
    assert [part.source.of_place for part in proven(look, both, "q")] == ["Agartala"]
    assert "The front setback shall not be less than 3 m." in look.seen and "Patna" in look.seen


def test_a_second_look_can_only_drop_and_never_blocks():
    both = [*gate("At least 3 m.", "front setback shall not be less than 3 m", 1)[0]]
    assert proven(Look(NoAnswer("away")), both, "q") == both
    assert proven(Look(True, True, False), both, "q") == both  # more answers than parts: nothing is added
    assert proven(Look(), both, "q") == both


def test_the_second_look_sees_the_headings_of_a_table():
    part = gate("3.0 m behind", "| 200 to 300 | 3.0 | 2.0 |", 3)[0]
    look = Look(False)
    assert proven(look, part, "How much behind?") == [] and "Front (m)" in look.seen

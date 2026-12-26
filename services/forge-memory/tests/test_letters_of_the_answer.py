"""Somebody writes Hinglish or English; the page is in Hindi. The answer must not come in Hindi letters."""

import pytest
from test_answer import hit

from forge_memory.answer.check import Part
from forge_memory.answer.tongue import in_their_letters, slipped
from forge_memory.read.ask import NoAnswer

HINDI = "स्टिल्ट फ्लोर की ऊँचाई अधिकतम 3.5 मीटर हो सकती है।"


class Again:
    def __init__(self, *lines):
        self.lines, self.seen = list(lines), []

    def ask(self, system, question, form, *, longest=1500):
        self.seen.append((system, question))
        if not self.lines:
            raise NoAnswer("away")
        return {"lines": self.lines}


def parts(*texts):
    return [Part(text, text, hit()) for text in texts]


@pytest.mark.parametrize("text, language, away", [(HINDI, "hinglish", True), (HINDI, "en", True), (HINDI, "hi", False), ("Stilt (स्टिल्ट) up to 3.5 m", "en", False)])
def test_when_the_letters_are_wrong(text, language, away):
    assert slipped(text, language) is away


def test_only_the_points_in_the_wrong_letters_are_said_again():
    model = Again("Stilt floor ki unchai maximum 3.5 meter ho sakti hai.")
    got = in_their_letters(model, parts("Plinth 1.2 m tak.", HINDI), "hinglish")
    assert [part.text for part in got] == ["Plinth 1.2 m tak.", "Stilt floor ki unchai maximum 3.5 meter ho sakti hai."] and got[1].words == HINDI
    assert len(model.seen) == 1 and "Plinth" not in model.seen[0][1]


@pytest.mark.parametrize("lines", [("Stilt 5.3 meter tak.",), (HINDI,), ("a 3.5", "b"), ()])
def test_a_point_that_changed_on_the_way_stays_as_it_was(lines):
    assert in_their_letters(Again(*lines), parts(HINDI), "hinglish")[0].text == HINDI


def test_nobody_is_asked_when_all_is_well():
    model = Again()
    assert in_their_letters(model, parts("Plinth 1.2 m tak."), "hinglish")[0].text == "Plinth 1.2 m tak." and not model.seen
    assert in_their_letters(model, parts(HINDI), "hi")[0].text == HINDI and not model.seen

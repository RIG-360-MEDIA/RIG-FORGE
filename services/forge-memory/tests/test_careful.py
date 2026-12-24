"""The last looks before an answer goes out: a later change, a special case, a place where the paper does not count."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from dataclasses import replace  # noqa: E402

from forge_memory.answer.careful import AREA, in_doubt  # noqa: E402
from forge_memory.answer.engine import Answerer, Place  # noqa: E402
from test_answer import NOTHING, StandFinder, StandModel, hit, says  # noqa: E402

TOWN = Place(7, "Sample State", "Lakeside")
OLD = replace(hit(1, "5. The front setback shall not be less than 3 m."), changes=(2,))
NEW = hit(2, "In clause 5 for the figure 3 m the figure 4 m shall be substituted.", code="change", paper="Sample Building (Amendment) Rules")
OLD_SAID = says("At least 3 m.", "front setback shall not be less than 3 m")


class Careful(StandModel):
    """looks: what the second look says of a point that holds this text. covers: what is said about the place."""

    def __init__(self, *answers, looks=(), covers=None, **more):
        super().__init__(*answers, **more)
        self.looks, self.covers, self.asked_covers = dict(looks), covers, 0

    def ask(self, system, question, form, *, longest=1500):
        keys = form["properties"]
        if "covers" in keys:
            self.asked_covers += 1
            return self.covers
        if "looks" in keys:
            return {"looks": [{"says": "", "holds": True, **next((more for text, more in self.looks.items() if text in point), {})} for point in question.split("\nPoint: ")[1:]]}
        return super().ask(system, question, form, longest=longest)


def reply(finder, model, question="How much front setback?", here=Place(7, "Sample State"), extent=None):
    return Answerer(finder, model, lambda name: None, extent=extent).answer("seal", question, here)


def test_a_figure_that_a_later_paper_changes_is_read_again_with_it():
    now = says("At least 4 m after the change.", "for the figure 3 m the figure 4 m shall be substituted", 2)
    model = Careful(OLD_SAID, now)
    got = reply(StandFinder([OLD, NEW]), model)
    assert [part.text for part in got.parts] == ["At least 4 m after the change."] and "Source 1 is the older text" in model.seen[-1]


def test_a_change_of_something_else_leaves_the_point():
    got = reply(StandFinder([OLD, NEW]), Careful(OLD_SAID, OLD_SAID))
    assert [part.text for part in got.parts] == ["At least 3 m."] and any("later paper changes this clause" in line for line in got.warnings)
    assert [part.text for part in reply(StandFinder([OLD, NEW]), Careful(OLD_SAID, NOTHING)).parts] == ["At least 3 m."]


def test_the_rule_for_the_special_case_comes_instead_of_the_general_one():
    general, special = hit(1), hit(3, "For a corner shop the front setback shall not be less than 6 m.")
    model = Careful(OLD_SAID, says("At least 6 m for a corner shop.", "the front setback shall not be less than 6 m"), looks={"At least 3 m": {"case_left": "corner shop"}})
    finder = StandFinder([general], [special])
    got = reply(finder, model, "How much front setback for a corner shop?")
    assert [part.text for part in got.parts] == ["At least 6 m for a corner shop."] and finder.asked[-1].question.startswith("corner shop: ")


def test_a_general_rule_is_told_as_one_when_no_special_one_is_found():
    got = reply(StandFinder([hit(1)], [hit(3, "Doors open outwards.")]), Careful(OLD_SAID, looks={"At least 3 m": {"case_left": "corner shop"}}), "How much front setback for a corner shop?")
    assert got.status == "answered" and any("general rule. I found no special rule for corner shop" in line for line in got.warnings)


LEFT_OUT = hit(9, "1. (2) These rules shall apply to all municipal areas but not to the Cantonment of Lakeside.")


def covers(answer, words="not to the Cantonment of Lakeside", source=1):
    return {"area": "Lakeside", "says": "", "words": words, "source": source, "covers": answer}


def test_no_figure_for_a_place_that_the_paper_leaves_out_itself():
    seen = []
    got = reply(StandFinder([hit(1)]), Careful(OLD_SAID, covers=covers("no")), here=TOWN, extent=lambda seal, place, files, day: seen.append(files) or [LEFT_OUT])
    assert got.status == "not_found" and got.parts == [] and "3 m" not in got.text and "not to the Cantonment of Lakeside" in got.text and seen == [["f1"]]


@pytest.mark.parametrize("said", [covers("not_said"), covers("yes"), covers("no", "never in Lakeside at all, by order"), covers("no", source=4)])
def test_only_words_of_the_paper_stop_an_answer(said):
    got = reply(StandFinder([hit(1)]), Careful(OLD_SAID, covers=said), here=TOWN, extent=lambda *a: [LEFT_OUT])
    assert got.status == "answered" and got.parts


def test_a_plain_question_about_a_place_we_hold_costs_no_extra_look():
    model = Careful(OLD_SAID, covers=covers("no"))
    assert reply(StandFinder([hit(1)]), model, extent=lambda *a: [LEFT_OUT]).status == "answered" and model.asked_covers == 0


@pytest.mark.parametrize("question, doubt", [("setback in the cantonment", True), ("गाँव में घर", True), ("Gram Panchayat area me ghar", True), ("sez building", True), ("front setback of a house", False),
                                             ("support for a wall", False)])
def test_which_questions_are_in_doubt(question, doubt):
    assert bool(AREA.search(question)) is doubt and in_doubt(Place(7, "Sample State"), question) is doubt and not in_doubt(None, question)

"""What a short second question is made into: the subject is never lost, and no figure comes in that the person did not say about this building."""

import pytest

from forge_memory.answer.reply import Turn
from forge_memory.answer.understand import ONLY_ELSEWHERE, understand

RAIN = Turn("Is rainwater harvesting compulsory for a 300 sq m plot in Hyderabad?", "Yes.")
BEDS = Turn("How many parking spaces for a 60 bed hospital in Chandigarh?", "It depends.")


class Says:
    """Gives one prepared reading after the other."""

    def __init__(self, *fulls, same=False, place="Bengaluru"):
        self.fulls, self.same, self.place, self.orders = list(fulls), same, place, []

    def ask(self, system, question, form, *, longest=0):
        self.orders.append(system)
        return {"full": self.fulls.pop(0), "same_case": self.same, "places": [{"name": self.place, "state": ""}]}


@pytest.mark.parametrize("question", ["And in Bengaluru?", "in Navi Mumbai?", "what about in Pune", "aur Pune mein?", "और पुणे में?"])
def test_the_same_question_in_another_town_is_about_the_same_plot(question):
    got = understand(Says("Is rainwater harvesting compulsory for a 300 sq m plot in Bengaluru?"), question, [RAIN], None)
    assert "300 sq m" in got["full"] and got["same_case"]


@pytest.mark.parametrize("question", ["What about another house in Pune?", "and in the hills?", "And for a school in Pune?", "in 2019?", "What is the FAR in Pune?"])
def test_what_is_more_than_another_town_is_left_to_the_model(question):
    assert not ONLY_ELSEWHERE.search(question)


def test_a_figure_of_the_building_before_is_left_out_and_the_subject_stays():
    model = Says("How many parking spaces for a hotel with 40 rooms and 60 beds in Chandigarh?", "How many parking spaces for a hotel with 40 rooms in Chandigarh?", place="Chandigarh")
    got = understand(model, "What about a hotel with 40 rooms?", [BEDS], None)
    assert got["full"] == "How many parking spaces for a hotel with 40 rooms in Chandigarh?" and "60" in model.orders[1] and "60" not in model.orders[0]


def test_a_figure_nobody_said_never_comes_in():
    model = Says("How many parking spaces for a hotel of 900 sq m?", "How many parking spaces for a hotel of 900 sq m?", place="")
    assert understand(model, "What about a hotel?", [BEDS], None)["full"] == "What about a hotel?"

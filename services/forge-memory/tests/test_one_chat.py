"""One chat for the rules, the office files and the projects. Each part says where it comes from, and follow-ups keep the place."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer, Place, Turn  # noqa: E402
from forge_memory.answer.measures import facts_of  # noqa: E402
from forge_memory.answer.tell import said_so_far  # noqa: E402
from forge_memory.read.ask import NoAnswer  # noqa: E402
from test_answer import HERE, StandFinder, StandModel, hit, says  # noqa: E402

RULE = "front setback shall not be less than 3 m"
NOTE = "On the lake side we kept a front setback of 4.5 m."


def office(n=50, body=NOTE, **more):
    return hit(n, body, **{**dict(code="office", origin="office", state="not checked", paper="Villa notes", project="Lake villa", clause=None), **more})


def chat(finder, model, files=(), *, here=HERE, known=None, **more):
    asked = []

    def look(question, also):
        asked.append((question, also))
        return list(files)

    answerer = Answerer(finder, model, lambda name: (known or {}).get(name), look)
    got = answerer.answer("seal", more.pop("question", "How much front setback did we keep, and what is the rule?"), here, **more)
    return got, asked


def both():
    return {"verdict": "answer", "detail": "", "parts": [
        {"words": RULE, "source": 1, "text": "The rule asks for at least 3 m."},
        {"words": "we kept a front setback of 4.5 m", "source": 2, "text": "You kept 4.5 m."}]}


def test_one_question_gets_a_part_from_the_rules_and_a_part_from_the_office():
    got, asked = chat(StandFinder([hit()]), StandModel(both()), [office()])
    assert got.status == "answered" and [p.source.origin for p in got.parts] == ["law", "office"]
    assert len(asked) == 1, "office files are always searched too"
    law, files = got.text.index("From the official papers"), got.text.index("From your office files")
    assert law < got.text.index("at least 3 m") < files < got.text.index("4.5 m")


def test_the_writer_is_told_which_source_is_an_office_file():
    model = StandModel(both())
    chat(StandFinder([hit()]), model, [office(state="older copy")])
    assert "OFFICE FILE" in model.seen[-1] and "Lake villa" in model.seen[-1] and "older copy" in model.seen[-1]


def test_a_rule_question_answered_only_from_an_office_file_says_so():
    only = says("The front setback is 4.5 m.", "we kept a front setback of 4.5 m", source=2)
    got, _ = chat(StandFinder([hit()]), StandModel(only, asks_rule=True), [office()], question="What front setback does the rule ask for?")
    assert any("office file" in line and "not the rule" in line for line in got.warnings)
    got, _ = chat(StandFinder([hit()]), StandModel(only, asks_rule=False), [office()], question="What front setback did we keep?")
    assert not any("not the rule" in line for line in got.warnings)


def test_an_older_copy_and_a_draft_of_an_office_file_are_named():
    only = says("You kept 4.5 m.", "we kept a front setback of 4.5 m", source=2)
    for state in ("older copy", "draft"):
        got, _ = chat(StandFinder([hit()]), StandModel(only), [office(state=state)])
        assert any("Villa notes" in line for line in got.warnings), state


def test_a_rule_question_without_a_place_is_asked_back_and_nothing_is_searched():
    finder, model = StandFinder([hit()]), StandModel(both(), asks_rule=True)
    got, _ = chat(finder, model, here=None, question="How much front setback is needed?")
    assert got.status == "ask" and got.missing == "place" and "3" not in got.text and finder.asked == []


def test_a_question_about_the_office_needs_no_place():
    only = says("You kept 4.5 m.", "we kept a front setback of 4.5 m")
    finder = StandFinder([hit()])
    got, _ = chat(finder, StandModel(only, asks_rule=False), [office()], here=None, question="What front setback did we keep?")
    assert got.status == "answered" and finder.asked == [] and got.place is None


def test_a_named_place_is_kept_for_the_next_question():
    first, _ = chat(StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=[{"name": "Oldtown", "state": ""}], asks_rule=True), here=None,
                    known={"Oldtown": Place(9, "Oldtown")}, question="front setback in Oldtown?")
    assert first.place == Place(9, "Oldtown")


def test_a_follow_up_is_made_complete_before_the_search():
    finder = StandFinder([hit()])
    model = StandModel(says("At least 3 m.", RULE), full="What rear setback is needed for a plot of 250 sq m?", asks_rule=True)
    got, asked = chat(finder, model, question="and at the rear?", before=[Turn("What front setback for a plot of 250 sq m?", "At least 3 m.")])
    assert finder.asked[0].question == "What rear setback is needed for a plot of 250 sq m?" == asked[0][0]
    assert "250 sq m" in model.seen[0], "the talk so far is given to the reader"
    assert got.status == "answered"


def test_a_figure_nobody_said_never_enters_the_follow_up():
    finder = StandFinder([hit()])
    chat(finder, StandModel(says("At least 3 m.", RULE), full="What rear setback is needed for a plot of 900 sq m?"), question="and at the rear?",
         before=[Turn("What front setback for a plot of 250 sq m?", "At least 3 m.")])
    assert finder.asked[0].question == "and at the rear?"


def test_a_figure_of_an_earlier_answer_is_no_proof():
    """Only what the person said may be repeated without proof. Our own last answer may not."""
    model = StandModel(says("7 m is needed, more than 3 m.", RULE), full="Is 7 m needed at the rear?")
    got, _ = chat(StandFinder([hit()]), model, question="is that needed at the rear?", before=[Turn("And the front?", "It is 7 m.")])
    assert got.status == "not_found"


def test_without_a_talk_before_it_the_question_is_never_rewritten():
    finder = StandFinder([hit()])
    chat(finder, StandModel(says("At least 3 m.", RULE), full="Something else"), question="front setback?")
    assert finder.asked[0].question == "front setback?"


def test_office_search_that_fails_does_not_stop_the_rules_but_is_said():
    def broken(question, also):
        raise OSError("office search is away")

    got = Answerer(StandFinder([hit()]), StandModel(says("At least 3 m.", RULE)), lambda name: None, broken).answer("seal", "front setback?", HERE)
    assert got.status == "answered" and any("could not be searched" in line for line in got.warnings)


def test_a_model_that_is_away_shows_both_kinds_of_passages():
    got, _ = chat(StandFinder([hit()]), StandModel(NoAnswer("away")), [office()])
    assert got.status == "no_model" and {h.origin for h in got.closest} == {"law", "office"}


def test_nothing_changes_when_there_are_no_office_files():
    model = StandModel(says("At least 3 m.", RULE))
    got, _ = chat(StandFinder([hit()]), model, question="front setback?")
    assert got.text == "At least 3 m." and "OFFICE" not in model.seen[-1]



def test_after_another_size_the_newest_one_counts():
    """The row for 400 sq m was refused because the talk had begun with 200 sq m."""
    first, now = "What front setback for a plot of 200 sq m in Dehradun?", "What front setback for a plot of 400 sq m in Dehradun?"
    said = said_so_far("And for 400 sq m?", now, [first])
    assert facts_of(said) == {"plot": 400.0} and "200" not in said
    assert facts_of(said_so_far("and at the rear?", first.replace("front", "rear"), [first])) == {"plot": 200.0}
    assert "9 m" in said_so_far("And for 400 sq m?", now, ["The road is 9 m wide.", first]), "what is not contradicted stays"
    assert "10 m" not in said_so_far("And for 400 sq m?", now, ["My plot is 10 m wide and 14 m deep."])
    assert said_so_far("Front setback?", "Front setback?", []) == "Front setback?"


def test_the_row_for_the_new_size_is_the_answer():
    table = "| Plot area | Front |\n|---|---|\n| 150 to 300 sq m | 3.0 m |\n| above 300 up to 500 sq m | 4.5 m |"
    model = StandModel(says("At least 4.5 m in front.", "| above 300 up to 500 sq m | 4.5 m |"), asks_rule=True, same_case=True, full="What front setback for a plot of 400 sq m?")
    got, _ = chat(StandFinder([hit(body=table, kind="table")]), model, question="And for 400 sq m?", before=[Turn("What front setback for a plot of 200 sq m?", "At least 3 m.")])
    assert got.status == "answered" and "4.5" in got.text


DEHRA = {"Dehradun": Place(277, "Dehradun", state="Uttarakhand")}


def _goes_on(question: str, before: str, places: list[dict[str, str]], **more):
    model = StandModel(says("At least 3 m.", RULE), places=places, asks_rule=True, full=f"{question} (Dehradun)", same_case=True, **more)
    return chat(StandFinder([hit()]), model, here=None, known=DEHRA, question=question, before=[Turn(before, "At least 3 m in Haridwar.")])[0]


def test_a_follow_up_stays_in_the_town_of_the_question_before():
    """ "And for 400 sq m?" was answered with "which city?" although the person had named Dehradun a moment ago."""
    got = _goes_on("And for the rear?", "What front setback in Dehradun?", [{"name": "Dehradun", "state": "Uttarakhand"}])
    assert got.status == "answered" and got.place == DEHRA["Dehradun"]


def test_a_town_that_only_our_own_answer_spoke_of_is_not_taken_over():
    got = _goes_on("And for the rear?", "What front setback is usual?", [{"name": "Haridwar", "state": "Uttarakhand"}])
    assert got.status == "ask" and got.missing == "place"

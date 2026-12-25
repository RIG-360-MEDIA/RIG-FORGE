"""Ready figures in front of the search: only for exactly this case, only with its page, and never instead of the search."""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal as D

import pytest

from forge_memory.answer.engine import Answerer
from forge_memory.answer.fits import case_of
from forge_memory.answer.place import Place
from forge_memory.answer.ready import Ready
from forge_memory.answer.wanted import for_this_case, wish
from forge_memory.search.figures import ReadyFigure
from test_answer import StandFinder, StandModel, hit, says

HERE = Place(7, "Sample State")
BODY = ("Table 7: Minimum setbacks for residential buildings\n| Plot size (sq m) | Front (m) | Rear (m) |\n|---|---|---|\n| up to 100 | 1.5 | 1 |\n| above 100 and up to 200 | 3 | 1.2 |\n| above 200 | 4.5 | 3 |")
PAGE = hit(50, BODY, kind="table", clause=None, look="good", heading="12. Setbacks")
FRONT, REAR, FAR = "rules.front_gap", "rules.rear_gap", "rules.far"


def between(low, high):
    return {"low": low, "high": high, "with_low": False, "with_high": high is not None}


def entry(n, type_, printed, row, col, plot=None, **more):
    rows = BODY.split("\n")[1:2] + BODY.split("\n")[3:]
    conditions = {"use": {"choice": "residential"}, **({"plot": between(*plot)} if plot else {}), **more.pop("conditions", {})}
    base = dict(id=n, type=type_, label="", num=D(printed), unit="m", printed=printed, value=D(printed), direction="at least", per=None, per_what="", conditions=conditions, piece=50, run_piece=50,
                row=row, col=col, row_words=rows[row].strip("| "), col_words="", page=4, clause=None, place=7, state="checked by a program", changed_by=())
    return ReadyFigure(**{**base, **more})


ALL = [entry(1, FRONT, "1.5", 1, 1, (None, 100)), entry(2, FRONT, "3", 2, 1, (100, 200)), entry(3, FRONT, "4.5", 3, 1, (200, None)),
       entry(4, REAR, "1", 1, 2, (None, 100)), entry(5, REAR, "1.2", 2, 2, (100, 200)), entry(6, REAR, "3", 3, 2, (200, None))]


class List:
    def __init__(self, entries=ALL, standing=None):
        self.entries, self.standing, self.asked = entries, standing, []

    def ready(self, seal, place, types):
        self.asked.append(types)
        return [one for one in self.entries if one.type in types]

    def stand(self, seal, ids):
        return set(ids) if self.standing is None else self.standing


class Opens(StandFinder):
    def __init__(self, *rounds, pages=(PAGE,)):
        super().__init__(*rounds)
        self.pages = pages

    def open(self, seal, ids, ask, day):
        return {one.piece: one for one in self.pages if one.piece in ids}


NOTHING = {"verdict": "not_there", "detail": "", "parts": []}


def ask(question, *answers, entries=None, finder=None, holds=(), place=HERE, day=None, **more):
    model = StandModel(*(answers or (NOTHING,)), **more)
    model.holds = list(holds)
    finder = finder or Opens([hit()])
    shelf = entries if isinstance(entries, List) else List(ALL if entries is None else entries)
    return Answerer(finder, model, lambda name: None, ready=Ready(shelf, finder, model)).answer("seal", question, place, day=day), model, shelf


def test_the_figure_for_exactly_this_case_with_its_page():
    got, *_ = ask("What is the minimum front setback for a house on a plot of 150 sq m?")
    assert got.status == "answered" and got.text == "Front gap (setback): at least 3 m (plot above 100 up to 200 sq m)"
    part, = got.parts
    assert part.source.piece == 50 and part.source.page == 4 and part.words == "| above 100 and up to 200 | 3 | 1.2 |"
    assert any("no person has checked it" in line for line in got.warnings) and "not checked by a person" in got.note


@pytest.mark.parametrize(("question", "language", "start"), [
    ("150 वर्ग मीटर के प्लॉट पर मकान के लिए सामने कितना सेटबैक चाहिए?", "hi", "सामने की खुली जगह"), ("150 sq m ke plot par ghar ke aage kitna setback chhodna hai?", "hinglish", "Saamne ki khuli jagah")])
def test_in_hindi_and_hinglish(question, language, start):
    got, *_ = ask(question, language=language)
    assert got.status == "answered" and got.text.startswith(start) and " 3 m" in got.text


def test_both_gaps_in_one_question():
    got, *_ = ask("Front and rear setback needed for a house on a 250 sqm plot?")
    assert [part.text.split(" (")[0] for part in got.parts] == ["Front gap", "Rear gap"] and "4.5 m" in got.text and "3 m" in got.text


@pytest.mark.parametrize(("question", "missing"), [("What is the front setback for a house?", "plot_size"), ("What front setback is needed on a plot of 150 sq m?", "use")])
def test_what_the_person_did_not_say_is_asked_for(question, missing):
    got, *_ = ask(question)
    assert got.status == "ask" and got.missing == missing and "one detail" in got.text and not got.parts


def test_the_search_answer_stays_below_the_question_and_below_the_figure():
    other = says("The front setback is at least 3 m.", "front setback shall not be less than 3 m")
    got, *_ = ask("What is the front setback for a house?", other)
    assert got.status == "ask" and got.missing == "plot_size" and got.text.endswith("The front setback is at least 3 m.") and len(got.parts) == 1
    got, *_ = ask("What is the front setback for a house on a 250 sq m plot?", other)
    assert got.status == "answered" and got.text.split("\n\n")[0].startswith("Front gap") and "at least 3 m." in got.text and [part.source.piece for part in got.parts] == [50, 1]


@pytest.mark.parametrize("question", [
    "What is the front setback for a shop on a 150 sq m plot?", "What is the size of a lift?", "How far may a balcony project into the front setback of a house on a 150 sq m plot?",
    "What is the fee for a smaller front setback, house on 150 sq m plot?", "My FAR is 2, which papers must I hand in?"])
def test_another_case_or_another_question_is_answered_as_today(question):
    got, *_ = ask(question)
    assert got.status == "not_found" and not got.parts


def test_the_very_end_of_a_step_belongs_to_the_side_that_claims_it():
    assert "1.5 m" in ask("Front setback for a house on a 100 sq m plot?")[0].text and " 3 m" in ask("Front setback for a house on a 200 sq m plot?")[0].text
    nobody = [replace(ALL[0], conditions={"plot": {**between(None, 100), "with_high": False}}), replace(ALL[1], conditions={"plot": between(100, 200)})]
    assert ask("Front setback for a house on a 100 sq m plot?", entries=nobody)[0].status == "not_found"


@pytest.mark.parametrize("why", ["not on its ground", "row changed", "page away", "second look", "another day", "town not held"])
def test_when_any_step_does_not_hold_the_search_answers_alone(why):
    question, more = "Front setback for a house on a 150 sq m plot?", {}
    if why == "not on its ground":
        more["entries"] = List(standing=set())
    elif why == "row changed":
        more["finder"] = Opens([hit()], pages=[replace(PAGE, body=BODY.replace("| 3 | 1.2 |", "| 3.6 | 1.2 |"))])
    elif why == "page away":
        more["finder"] = Opens([hit()], pages=[])
    elif why == "second look":
        more["holds"] = [False]
    elif why == "another day":
        more["day"] = "2019-01-01"
    else:
        more["place"] = Place(7, "Sample State", not_held="Smalltown")
    got, *_ = ask(question, **more)
    assert not got.parts and got.status == "not_found"


def test_a_figure_that_a_later_paper_put_in_shows_both_pages():
    change = hit(60, "2. In the said rules, in Table 7, for the figure \"3\", the figure \"3.6\" shall be substituted.", code="change")
    changed = replace(ALL[1], num=D("3.6"), value=D("3.6"), printed="3.6", piece=60, changed_by=(60,))
    got, *_ = ask("Front setback for a house on a 150 sq m plot?", entries=[ALL[0], changed, ALL[2]], finder=Opens([hit()], pages=[PAGE, change]))
    part, = got.parts
    assert "3.6 m" in part.text and [page.piece for page in part.based_on] == [60, 50]


def test_the_narrow_use_goes_before_the_wide_one_and_two_figures_for_one_case_say_nothing():
    case, wanted = case_of("house on 150 sq m plot, front setback?"), wish("house on 150 sq m plot, front setback?", (), case_of("x"))
    house = replace(ALL[1], id=9, value=D(2), conditions={**ALL[1].conditions, "use": {"choice": "house"}})
    assert [one.id for one in for_this_case([ALL[1], house], case, wanted)[0]] == [9]
    assert for_this_case([ALL[1], replace(ALL[1], id=9, value=D(2))], case, wanted) == ([], "")


def test_a_condition_nobody_can_be_asked_for_leaves_it_to_the_search():
    deep = replace(ALL[1], conditions={**ALL[1].conditions, "depth": between(10, 20)})
    assert ask("Front setback for a house on a 150 sq m plot?", entries=[deep])[0].status == "not_found"


@pytest.mark.parametrize(("question", "types", "extra"), [
    ("What FAR is allowed for a house?", (FAR,), False), ("Maximum FAR with purchasable FAR?", (FAR,), True), ("What is the setback?", (FRONT, "rules.side_gap", REAR), False),
    ("kitni parking chahiye hotel ke liye?", ("rules.parking", "rules.parking_share"), False), ("Maximum height of a school building?", ("rules.height",), False),
    ("Setback for a building of height 12 m?", (FRONT, "rules.side_gap", REAR), False), ("What is the size of a parking bay?", (), False), ("Which paper replaced the 2014 rules?", (), False),
    ("My FAR is 2.5, what ground coverage is allowed?", ("rules.ground_cover",), False)])
def test_which_figure_is_asked_for(question, types, extra):
    got = wish(question, (), case_of(question))
    assert (got.types, got.extra) == (types, extra)


def test_a_list_that_breaks_costs_nothing_and_without_it_nothing_changes():
    class Broken(List):
        def ready(self, *_):
            raise RuntimeError("away")

    question, answer = "Front setback for a house on a 150 sq m plot?", says("The front setback is at least 3 m.", "front setback shall not be less than 3 m")
    broken = ask(question, answer, entries=Broken())[0]
    plain = Answerer(StandFinder([hit()]), StandModel(answer), lambda name: None).answer("seal", question, HERE)
    assert broken.text == plain.text and broken.parts == plain.parts and broken.warnings == plain.warnings


def test_it_is_off_unless_somebody_turns_it_on(monkeypatch):
    from forge_memory.answer import open as opened

    assert opened.READY_FIGURES is False


def test_a_figure_for_hotels_is_not_told_for_a_guest_house():
    hotels = [replace(one, conditions={**one.conditions, "use": {"choice": "hotel"}}) for one in ALL]
    asked = "What is the minimum front setback for a {} on a plot of 150 sq m?"
    assert ask(asked.format("hotel"), entries=hotels)[0].status == "answered"
    assert not ask(asked.format("guest house"), entries=hotels)[0].parts

"""The answer is only as good as its checks: every figure must stand in the quoted words, and the quoted words on a real page."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer, Place
from forge_memory.answer.sources import source_text as _source_text
from forge_memory.answer.tell import _papers, _short
from forge_memory.read.ask import NoAnswer
from forge_memory.search.found import Draft, Found, Hit

HERE = Place(7, "Sample State")
TABLE = "Open spaces\n| Plot area | Front (m) | Rear (m) |\n|---|---|---|\n| 100 to 200 | 2.5 | 1.5 |\n| 200 to 300 | 3.0 | 2.0 |"


def hit(n=1, body="5. The front setback shall not be less than 3 m.", **more):
    base = dict(piece=n, file=f"f{n}", page=4, spots=[], paper="Sample Building Rules", dated=date(2020, 3, 5), heading="", clause="5", kind="clause",
                body=body, how="text", code="latest", words="latest rule we hold", only_in=None, by_person=False)
    return Hit(**{**base, **more})


class StandFinder:
    def __init__(self, *rounds, drafts=()):
        self.rounds, self.drafts, self.asked = list(rounds), list(drafts), []

    def find(self, seal, ask):
        self.asked.append(ask)
        return Found(list(self.rounds[min(len(self.asked), len(self.rounds)) - 1]), self.drafts)


class StandModel:
    name = "stand-in"

    def __init__(self, *answers, **understood):
        self.answers = list(answers)
        self.understood = {"language": "en", "english": "", "other_words": [], "places": [], "asked_day": "", "same_case": True, **understood}
        self.seen, self.holds, self.belongs = [], [], []

    def ask(self, system, question, form, *, longest=1500):
        self.seen.append(question)
        if "language" in form["properties"]:
            return self.understood
        if "looks" in form["properties"]:  # the second look at every point
            self.seen.pop()
            return {"looks": [{"says": "", "holds": one} for one in self.holds or [True] * question.count("\nPoint: ")]}
        if "belongs" in form["properties"]:  # which sentences beside the rule belong to it
            self.seen.pop()
            return {"belongs": self.belongs}
        given = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(given, Exception):
            raise given
        return given


def says(text, words, source=1, verdict="answer", detail=""):
    return {"verdict": verdict, "detail": detail, "parts": [{"words": words, "source": source, "text": text}]}


def reply(finder, model, question="How much front setback?", **more):
    return Answerer(finder, model, lambda name: more.pop("known", {}).get(name)).answer("seal", question, HERE)


def test_a_backed_answer_goes_out_with_its_page():
    got = reply(StandFinder([hit()]), StandModel(says("The front setback is at least 3 m.", "front setback shall not be less than 3 m")))
    assert got.status == "answered" and got.parts[0].source.page == 4
    assert "not checked by a person" in got.note


def test_a_figure_that_is_not_in_the_quoted_words_never_goes_out():
    got = reply(StandFinder([hit()]), StandModel(says("The front setback is 4 m.", "front setback shall not be less than 3 m")))
    assert got.status == "not_found" and got.parts == []


def test_invented_words_never_go_out():
    got = reply(StandFinder([hit()]), StandModel(says("The front setback is 4 m.", "the front setback shall be 4 m in all zones")))
    assert got.status == "not_found"


def test_a_second_try_is_told_what_was_wrong():
    good = says("At least 3 m.", "front setback shall not be less than 3 m")
    model = StandModel(says("It is 4 m.", "front setback shall not be less than 3 m"), good)
    assert reply(StandFinder([hit()]), model).status == "answered"
    assert "4" in model.seen[-1] and "not in the words" in model.seen[-1]


@pytest.mark.parametrize("words, kept", [
    ("Open spaces\n| Plot area | Front (m) | Rear (m) |\n|---|---|---|\n| 200 to 300 | 3.0 | 2.0 |", "| 200 to 300 | 3.0 | 2.0 |"),
    ("| Plot area | Front (m) | Rear (m) |\n| 200 to 300 | 3.0 | 2.0 |", "| 200 to 300 | 3.0 | 2.0 |"),
    ("Open spaces\n| 200 to 300 | 3.5 | 2.0 |", None),  # a row that does not stand there
    ("Side spaces of schools\n| 200 to 300 | 3.0 | 2.0 |", None),  # a title that does not stand there
])
def test_a_row_may_be_quoted_with_the_title_and_the_columns_of_its_table(words, kept):
    from forge_memory.answer.check import from_body, quoted
    got = from_body(words, hit(body=TABLE, kind="table"))
    assert got == (kept or words) and (quoted(got, TABLE) is not None) is bool(kept)


def test_a_table_answer_must_quote_one_row():
    table = hit(body=TABLE, kind="table")
    right = says("3.0 m in front for a plot of 200 to 300", "| 200 to 300 | 3.0 | 2.0 |")
    wrong_row = says("2.5 m in front for a plot of 200 to 300", "| 200 to 300 | 3.0 | 2.0 |")
    assert reply(StandFinder([table]), StandModel(right)).status == "answered"
    assert reply(StandFinder([table]), StandModel(wrong_row)).status == "not_found"


def test_a_figure_from_the_question_may_be_repeated():
    got = reply(StandFinder([hit(body=TABLE, kind="table")]), StandModel(says("For your 250 sq m plot: 3.0 m", "| 200 to 300 | 3.0 | 2.0 |")),
                question="front setback for a 250 sq m plot?")
    assert got.status == "answered"


def test_it_asks_back_only_when_the_pages_really_give_different_answers():
    two = {"verdict": "depends", "detail": "plot size", "parts": [
        {"words": "| 100 to 200 | 2.5 | 1.5 |", "source": 1, "text": "100 to 200: 2.5 m"},
        {"words": "| 200 to 300 | 3.0 | 2.0 |", "source": 1, "text": "200 to 300: 3.0 m"}]}
    got = reply(StandFinder([hit(body=TABLE, kind="table")]), StandModel(two))
    assert got.status == "ask" and got.missing == "plot size" and len(got.parts) == 2
    one = {**two, "parts": two["parts"][:1]}
    assert reply(StandFinder([hit(body=TABLE, kind="table")]), StandModel(one)).status == "answered"
    # In both cases it is the same figure: nothing hangs on the fact
    same = {**two, "parts": [{"words": "| 100 to 200 | 2.5 | 1.5 |", "source": 1, "text": "Group A: 2.5 m"}, {"words": "| 100 to 200 | 2.5 | 1.5 |", "source": 1, "text": "Group B also: 2.5 m"}]}
    assert reply(StandFinder([hit(body=TABLE, kind="table")]), StandModel(same), question="front setback for a 150 sq m plot?").status == "answered"
    # "It depends on: ." asks for nothing: both cases are told instead
    unnamed = reply(StandFinder([hit(body=TABLE, kind="table")]), StandModel({**two, "detail": " "}))
    assert unnamed.status == "answered" and "100 to 200" in unnamed.text and "200 to 300" in unnamed.text


def test_not_found_looks_once_more_with_other_passages_then_says_so():
    nothing = {"verdict": "not_there", "detail": "", "parts": []}
    finder = StandFinder([hit(1)], [hit(1), hit(2, "Rear setback 2 m")])
    model = StandModel(nothing)
    got = reply(finder, model)
    assert got.status == "not_found" and len(finder.asked) == 2
    assert "Rear setback" in model.seen[-1] and "shall not be less" not in model.seen[-1], "the second look brings new passages only"


def test_nothing_found_at_all_does_not_even_ask_the_model():
    model = StandModel(says("3 m", "3 m"))
    assert reply(StandFinder([]), model).status == "not_found" and len(model.seen) == 1


def test_a_later_change_of_the_quoted_clause_is_always_named():
    change = hit(2, "In rule 5 for 3 m the words 4 m shall be substituted", code="change", paper="Sample Amendment 2022")
    main = hit(1, changes=(2,))
    got = reply(StandFinder([main, change]), StandModel(says("At least 3 m.", "front setback shall not be less than 3 m")))
    assert any("Sample Amendment 2022" in line for line in got.warnings)


def test_an_unclear_figure_from_a_scan_says_so():
    got = reply(StandFinder([hit(body="5. The front setback shall not be less than 15 or 1.5 (unclear) m.")]),
                StandModel(says("The front setback is 1.5 m.", "front setback shall not be less than 15 or 1.5 (unclear) m")))
    assert got.status == "answered" and any("hard to read" in line for line in got.warnings)


def test_a_known_draft_is_named_but_not_used():
    got = reply(StandFinder([hit()], drafts=[Draft("d", "Sample Rules 2026", date(2026, 1, 1), 1)]),
                StandModel(says("At least 3 m.", "front setback shall not be less than 3 m")))
    assert any("Sample Rules 2026" in line and "draft" in line for line in got.warnings)


def test_a_named_place_that_is_known_moves_the_search_there():
    finder = StandFinder([hit()])
    model = StandModel(says("At least 3 m.", "front setback shall not be less than 3 m"), places=[{"name": "Oldtown", "state": ""}])
    Answerer(finder, model, lambda name: Place(9, "Oldtown") if name == "Oldtown" else None).answer("seal", "setback in Oldtown?", HERE)
    assert finder.asked[0].place == 9


def test_a_named_place_that_is_not_known_is_said_openly():
    model = StandModel(says("At least 3 m.", "front setback shall not be less than 3 m"), places=[{"name": "Newtown", "state": ""}])
    got = reply(StandFinder([hit()]), model, question="setback in Newtown?")
    assert any("Newtown" in line for line in got.warnings)


def test_a_place_the_model_invented_is_ignored():
    finder = StandFinder([hit()])
    model = StandModel(says("At least 3 m.", "front setback shall not be less than 3 m"), places=[{"name": "Oldtown", "state": ""}])
    got = Answerer(finder, model, lambda name: Place(9, "Oldtown")).answer("seal", "how much setback?", HERE)
    assert finder.asked[0].place == 7 and got.warnings == []


def test_a_model_that_is_away_gives_the_passages_and_no_answer():
    got = reply(StandFinder([hit()]), StandModel(NoAnswer("no model there")))
    assert got.status == "no_model" and got.parts == [] and got.closest


def test_a_hindi_question_is_also_searched_in_english():
    finder = StandFinder([hit()])
    model = StandModel(says("कम से कम 3 m.", "front setback shall not be less than 3 m"), language="hi", english="How much front setback is needed?")
    got = reply(finder, model, question="सामने कितनी जगह छोड़नी है?")
    assert "How much front setback is needed?" in finder.asked[0].also and "जाँच" in got.note


def test_the_page_number_is_no_proof_for_a_figure():
    got = reply(StandFinder([hit()]), StandModel(says("Page 4: the front setback is 4 m.", "front setback shall not be less than 3 m")))
    assert got.status == "not_found"


def test_a_figure_taken_only_from_the_question_is_no_proof():
    got = reply(StandFinder([hit()]), StandModel(says("Yes, 2 m is enough.", "front setback shall not be less than 3 m")), question="is 2 m in front enough?")
    assert got.status == "not_found"


def test_naming_the_rule_and_the_page_is_fine():
    got = reply(StandFinder([hit()]), StandModel(says("At least 3 m (rule 5, page 4).", "front setback shall not be less than 3 m")))
    assert got.status == "answered"


def test_a_town_we_hold_no_paper_for_never_gets_the_rule_of_another_town():
    finder = StandFinder([hit()])
    got = reply(finder, StandModel(says("The front setback is at least 3 m.", "front setback shall not be less than 3 m"), places=[{"name": "Sampletown", "state": ""}]),
                "How much front setback in Sampletown?")
    assert finder.asked[0].strict and finder.asked[0].place == HERE.id and "Sampletown" in " ".join(got.warnings)
    reply(finder, StandModel(says("x", "y"), places=[{"name": "Sample State", "state": ""}]), "How much front setback in Sample State?")
    assert not finder.asked[-1].strict, "the state itself is not an unknown town"


def test_the_writer_is_told_whose_rule_it_is_and_where_it_does_not_count():
    model = StandModel(says("The front setback is at least 3 m.", "front setback shall not be less than 3 m"))
    reply(StandFinder([hit(of_place="Sample State", not_in="Sampletown")]), model)
    assert "rule of Sample State" in model.seen[-1] and "does not count in Sampletown" in model.seen[-1]


def test_a_rule_that_may_have_a_newer_text_says_so_loudly():
    old = hit(words="latest final text we hold, dated 2004-12-04; another paper of this family is not sorted for sure")
    got = reply(StandFinder([old]), StandModel(says("At least 3 m.", "front setback shall not be less than 3 m")))
    assert got.status == "answered" and any("may be newer" in line for line in got.warnings)


def test_what_was_noted_about_a_paper_is_told_to_the_reader():
    noted = hit(words="latest final text we hold; warning: The part on four floors is stopped by a court.")
    got = reply(StandFinder([noted]), StandModel(says("At least 3 m.", "front setback shall not be less than 3 m")))
    assert got.status == "answered" and any("Sample Building Rules" in line and line.endswith("The part on four floors is stopped by a court.") for line in got.warnings)


def test_the_proof_is_copied_before_the_verdict_is_given():
    from forge_memory.answer.sources import ANSWER_FORM

    assert list(ANSWER_FORM["properties"]) == ["where", "parts", "detail", "verdict"] and ANSWER_FORM["required"][-1] == "verdict"


def test_what_was_overlooked_among_many_passages_is_read_once_more_with_few():
    seen = []

    class Overlooks(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "verdict" in form["properties"]:
                seen.append(question)
                if "[5]" in question:
                    return {"where": "source [6] speaks of it, but gives no figure", "parts": [], "detail": "", "verdict": "not_there"}
                return says("At least 3 m.", "front setback shall not be less than 3 m", source=next(n for n in range(1, 5) if f"[{n}] Rules six" in question))
            return super().ask(system, question, form, longest=longest)

    many = [hit(piece=n, body=f"Another matter number {n}.", paper="Other rules") for n in range(1, 6)] + [hit(piece=6, paper="Rules six")]
    got = reply(StandFinder(many), Overlooks(says("x", "y")), "How much front setback?")
    assert got.status == "answered" and got.parts[0].source.piece == 6 and len(seen) == 2 and "[5]" not in seen[1]


def test_a_model_that_runs_in_circles_is_asked_once_more(monkeypatch):
    import io
    import json

    from forge_memory.read import ask as asking

    sent = []

    def answer(request, timeout):
        sent.append(json.loads(request.data))
        cut = len(sent) == 1
        return io.BytesIO(json.dumps({"choices": [{"finish_reason": "length" if cut else "stop", "message": {"content": "{" if cut else '{"a": 1}'}}]}).encode())

    monkeypatch.setattr(asking.urllib.request, "urlopen", answer)
    assert asking.OwnModel("http://127.0.0.1:1", "m").ask("s", "q", {}) == {"a": 1}
    assert [one["temperature"] for one in sent] == [0.0, 0.4]


CLASSES = hit(1, "| Type of occupancy | F.A.R. |\n|---|---|\n| Residential - A | 3.0 |\n| Residential - B | 2.5 |", kind="table", clause="39")
MEANT = hit(2, "Residential A: any building for normal residential purposes not exceeding 150 sq.m floor area. Residential B: residential accommodation exceeding 150 sq.m floor area.",
            clause="3", page=13)
BOTH_CLASSES = {"verdict": "depends", "detail": "which residential class", "parts": [
    {"words": "| Residential - A | 3.0 |", "source": 1, "text": "Residential A: 3.0."}, {"words": "| Residential - B | 2.5 |", "source": 1, "text": "Residential B: 2.5."}]}
LARGE = "How much floor area ratio for a house, all floors far above 150 sq m?"


def test_what_a_named_class_means_is_looked_up_before_the_person_is_asked():
    settled = {"verdict": "answer", "detail": "", "parts": [
        {"words": "Residential B: residential accommodation exceeding 150 sq.m floor area", "source": 2, "text": "A house above 150 sq m counts as Residential B."},
        {"words": "| Residential - B | 2.5 |", "source": 1, "text": "Its floor area ratio is 2.5."}]}
    finder, model = StandFinder([CLASSES], [MEANT]), StandModel(BOTH_CLASSES, settled)
    got = reply(finder, model, LARGE)
    assert finder.asked[1].question == "meaning of Residential A and Residential B"
    assert got.status == "answered" and [part.source.page for part in got.parts] == [13, 4] and "3.0" not in got.text


def test_when_the_meaning_does_not_settle_it_the_person_is_asked():
    finder, model = StandFinder([CLASSES], [MEANT]), StandModel(BOTH_CLASSES, {"verdict": "not_there", "detail": "", "parts": []})
    got = reply(finder, model, "How much floor area ratio for a house?")
    assert got.status == "ask" and len(got.parts) == 2


def test_figures_that_hang_on_the_plot_size_start_no_search_for_a_meaning():
    two = {"verdict": "depends", "detail": "plot size", "parts": [
        {"words": "| 0 to 100 | 1.5 |", "source": 1, "text": "Up to 100: 1.5."}, {"words": "| 101 to 300 | 2.0 |", "source": 1, "text": "101 to 300: 2.0."}]}
    finder = StandFinder([hit(1, "| Plot | F.A.R. |\n|---|---|\n| 0 to 100 | 1.5 |\n| 101 to 300 | 2.0 |", kind="table")])
    assert reply(finder, StandModel(two)).status == "ask" and len(finder.asked) == 1


def test_rules_of_one_town_only_are_no_answer_for_who_never_named_it():
    town_rule = hit(only_in="Oldtown")
    said = says("At least 3 m.", "front setback shall not be less than 3 m")
    got = reply(StandFinder([town_rule]), StandModel(said))
    assert got.status == "ask" and got.missing == "place" and "Oldtown" in got.text.splitlines()[0] and got.parts
    got = reply(StandFinder([town_rule]), StandModel(said), question="how much front setback in Oldtown?")
    assert got.status == "answered"
    got = reply(StandFinder([town_rule, hit(2)]), StandModel({**said, "parts": [*said["parts"], {**said["parts"][0], "source": 2}]}))
    assert got.status == "answered"  # a rule for everywhere stands beside it


def test_a_question_that_was_not_understood_gets_no_answer():
    class Half(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "language" in form["properties"]:
                raise NoAnswer("cut off")
            return super().ask(system, question, form, longest=longest)

    got = reply(StandFinder([hit()]), Half(says("At least 3 m.", "front setback shall not be less than 3 m")))
    assert got.status == "no_model" and not got.parts and "not working" in got.text


def test_the_right_words_with_the_wrong_number_are_taken_from_where_they_stand():
    other = hit(2, body="9. The rear setback shall not be less than 2 m.", page=8)
    said = says("At least 2 m.", "The rear setback shall not be less than 2 m", source=1)
    got = reply(StandFinder([hit(), other]), StandModel(said))
    assert [part.source.page for part in got.parts] == [8]
    twice = reply(StandFinder([hit(), other, hit(3, body=other.body, page=9)]), StandModel(said))
    assert not twice.parts, "two pages say it: which one is meant is not guessed"


SIGNS = "Plans for residential buildings on plot up to 100 m2 and up to two storeys or 7.5 m in height may be signed by a supervisor"


@pytest.mark.parametrize("text, question, minded", [
    ("A supervisor may sign up to two storeys or 7.5 m.", "Who may sign?", True), ("A supervisor may sign for plots up to 100 sq m, two storeys, 7.5 m.", "Who may sign?", False),
    ("A supervisor may sign up to two storeys or 7.5 m.", "Who may sign for a plot of 100 sq m?", False)])
def test_a_limit_of_the_rule_that_the_answer_leaves_out_is_said(text, question, minded):
    got = reply(StandFinder([hit(body=f"7. {SIGNS}.")]), StandModel(says(text, SIGNS)), question)
    assert got.status == "answered" and any("on plot up to 100 m2" in line for line in got.warnings) is minded


def test_the_number_of_a_section_is_no_limit():
    words = "Action is taken under Section 6 of the Act by the authority"
    assert not reply(StandFinder([hit(body=f"7. {words}.")]), StandModel(says("The authority acts.", words))).warnings


class Special(StandModel):
    """The second look says of every point about a ramp that it is for disabled people only."""

    def ask(self, system, question, form, *, longest=1500):
        if "looks" not in form["properties"]:
            return super().ask(system, question, form, longest=longest)
        points = question.split("\nPoint: ")[1:]
        return {"looks": [{"says": "", "only_for": "entrances for disabled people." if "1.35" in point else "", "holds": True} for point in points]}


RAMP = says("At least 1.35 m wide.", "stairs near the entrance for the handicapped shall be 1.35 m wide")
STAIR = says("At least 1 m wide.", "The minimum width of a staircase shall be 1 m")
NOTHING = {"verdict": "not_there", "detail": "", "parts": []}


def test_the_general_rule_comes_before_one_for_a_special_case():
    ramp, stair = hit(1, "The stairs near the entrance for the handicapped shall be 1.35 m wide."), hit(2, "The minimum width of a staircase shall be 1 m.")
    got = reply(StandFinder([ramp, stair]), Special(RAMP, STAIR), "How wide is a staircase in a house?")
    assert [part.text for part in got.parts] == ["At least 1 m wide.", "At least 1.35 m wide."]
    assert any(line.endswith("special case: entrances for disabled people.") for line in got.warnings), "it stays, named as what it is"
    got = reply(StandFinder([ramp], [ramp, stair]), Special(RAMP, STAIR), "How wide is a staircase in a house?")
    assert got.parts[0].text == "At least 1 m wide.", "also when it stands further down in the search"


def test_a_rule_for_a_special_case_alone_is_told_as_what_it_is():
    ramp = hit(1, "The stairs near the entrance for the handicapped shall be 1.35 m wide.")
    got = reply(StandFinder([ramp, hit(3, "Doors open outwards.")]), Special(RAMP, NOTHING), "How wide is a staircase in a house?")
    assert got.status == "answered" and any("special case: entrances for disabled people. I did not find" in line for line in got.warnings)


def test_a_table_for_bought_rights_never_stands_for_the_general_one():
    row = "| Above 36 and up to 48 | {} |"
    bought = hit(1, "| Height of the building including TDR floor (m) | All round setback (m) |\n|---|---|\n" + row.format(8))
    general = hit(2, "| Height of building (m) | All round open space (m) |\n|---|---|\n" + row.format(10))
    eight, ten = says("The setback is 8 m.", "Above 36 and up to 48 | 8"), says("The open space is 10 m.", "Above 36 and up to 48 | 10")
    got = reply(StandFinder([bought, general]), StandModel(eight, ten), "How much open space around a building 45 m high?")
    assert got.parts[0].text == "The open space is 10 m." and any("TDR" in line for line in got.warnings)
    got = reply(StandFinder([bought, general]), StandModel(eight), "How much open space around a building 45 m high with TDR floors?")
    assert [part.text for part in got.parts] == ["The setback is 8 m."] and not any("special case" in line for line in got.warnings)


def test_the_sentence_above_a_table_is_told_and_says_what_the_table_is_for():
    row = "| Up to 18 | {} |"
    bought = replace(hit(1, "| Road (m) | Front setback (m) |\n|---|---|\n" + row.format("1.50"), kind="table"), lead="Two more floors with TDR, keeping the setbacks given below:")
    general = hit(2, "| Road (m) | Front setback (m) |\n|---|---|\n" + row.format("3.0"), kind="table")
    model = StandModel(says("The front setback is 1.50 m.", "Up to 18 | 1.50"), says("The front setback is 3.0 m.", "Up to 18 | 3.0"))
    got = reply(StandFinder([bought, general]), model, "Front setback on a 10 m road?")
    assert got.parts[0].text == "The front setback is 3.0 m."
    assert "keeping the setbacks given below" in _source_text(1, bought, {})


@pytest.mark.parametrize("question, told, language", [("we want to put up a small nursing home in AP, what is the minimum plot size?", "hinglish", "en"), ("AP me kitna setback chhodna padega?", "en", "hinglish"),
                                                      ("सामने कितनी जगह छोड़नी है?", "en", "hi"), ("rear setback?", "hinglish", "hinglish")])
def test_the_answer_comes_in_the_language_of_the_question(question, told, language):
    model = StandModel(says("At least 3 m.", "front setback shall not be less than 3 m"), language=told)
    assert Answerer(StandFinder([hit()]), model, lambda name: None).answer("seal", question, Place(7, "Sample State")).language == language


def test_a_calculation_is_shown_in_the_language_of_the_answer():
    from forge_memory.answer.words import calculated
    line = "तहखाना: 600 sqm ≥ 500 sqm: yes (the page does not say in so many words that this is the limit, please check)"
    assert calculated(line, "hi").startswith("तहखाना: 600 sqm ≥ 500 sqm: हाँ (") and "please" not in calculated(line, "hi")
    assert calculated(line, "en") == line and calculated("Total: 2 + 3 = 5", "hinglish") == "Total: 2 + 3 = 5"


def test_several_changes_are_told_in_one_line():
    papers = {"Sample Rules, 2017: change of 2026-07-29": {6, 5}, "Sample Rules, 2017: change of 2025-06-26": {3}, "Other Act (2020-01-01)": {1}}
    assert _papers(papers, "en") == "Other Act (2020-01-01), page 1; Sample Rules, 2017: change of 2025-06-26, page 3; change of 2026-07-29, page 5, 6"


def test_the_direct_reply_is_left_out_when_the_points_say_the_same():
    points = "The front gap is 4 m.\nThe height is 18 m."
    assert _short("The front gap is 4 m. The height is 18 m.", points) == "" and _short("", points) == ""
    assert _short("Yes, it fits: the front gap is 4 m.", points).startswith("Yes")

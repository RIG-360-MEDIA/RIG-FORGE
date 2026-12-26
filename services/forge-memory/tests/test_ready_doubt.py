"""A ready figure is not told while something beside it may be a more special rule and is not read for certain. Then the search answers alone, and the page to look at is named."""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal as D
from threading import Lock

import pytest

from forge_memory.answer.asked import Asked
from forge_memory.answer.fits import case_of
from forge_memory.answer.ready import Ready
from forge_memory.answer.reply import Reply
from forge_memory.answer.task import Looked
from forge_memory.answer.wanted import in_the_way, wish
from forge_memory.figures.doubt import could_be_for, may_be
from forge_memory.figures.steps import Step
from forge_memory.search.figures import Doubt
from test_answer import StandModel, hit, says
from test_ready_answer import ALL, FAR, FRONT, HERE, List, Opens, ask, between

ASKED = "What is the minimum front setback for a house on a plot of 150 sq m?"


def beside(*cases, page=9, paper="Made-up Rules", entries=ALL):
    """The same list, with one doubtful thing next to every front gap."""
    doubt = Doubt(cases, paper, page, "the unit makes no sense")
    return [replace(one, doubts=(doubt,)) if one.type == FRONT else one for one in entries]


@pytest.mark.parametrize("cases", [
    ({"plot": between(140, 160), "use": {"choice": "residential"}},), ({"plot": between(120, 300)},), ({"use": {"choice": "house"}},), (), ({},), ({"road": between(None, 9)},), ({"zone": {"choice": "residential"}},),
    ({"plot": between(500, None)}, {"plot": between(100, 200)})],
    ids=["narrower, inside", "partly over it", "the narrower use", "nobody knows for whom", "no condition", "a road that was not named", "a zone that was not named", "one of its two cases"])
def test_what_may_be_the_rule_for_this_case_keeps_the_figure_back_and_names_its_page(cases):
    got, *_ = ask(ASKED, entries=beside(*cases))
    assert not got.parts and got.status == "not_found"
    line, = (line for line in got.warnings if "more special rule may apply" in line)
    assert "Made-up Rules, page 9" in line


@pytest.mark.parametrize("cases", [({"plot": between(200, 300)},), ({"use": {"choice": "hotel"}},), ({"old_new": {"choice": "old"}, "plot": between(None, 100)},), ({"use": {"choice": "not residential"}},)],
                         ids=["other plots", "another use", "smaller plots", "all but homes"])
def test_a_doubt_that_is_for_others_only_changes_nothing(cases):
    got, *_ = ask(ASKED, entries=beside(*cases))
    assert got.status == "answered" and " 3 m" in got.text and not any("special rule" in line for line in got.warnings)


def test_the_search_answers_as_ever_with_the_line_below():
    other = says("The front setback is at least 3 m.", "front setback shall not be less than 3 m")
    got, *_ = ask(ASKED, other, entries=beside())
    assert got.status == "answered" and got.text == "The front setback is at least 3 m." and [part.source.piece for part in got.parts] == [1] and any("page 9" in line for line in got.warnings)


def test_only_the_figure_with_the_doubt_is_kept_back():
    got, *_ = ask("Front and rear setback needed for a house on a 250 sqm plot?", entries=beside())
    part, = got.parts
    assert part.text.startswith("Rear gap") and any("more special rule may apply" in line for line in got.warnings)


def test_no_detail_is_asked_for_when_it_would_not_help():
    asked = "What is the front setback for a house?"
    assert ask(asked, entries=beside())[0].status == "not_found"
    assert ask(asked, entries=beside({"plot": between(500, None)}))[0].missing == "plot_size", "with the size of the plot it may turn out to be for others"


def test_a_page_the_person_may_not_open_is_not_named_and_not_too_many_are():
    closed = [replace(one, doubts=(Doubt(),)) for one in ALL]
    line, = (line for line in ask(ASKED, entries=closed)[0].warnings if "special rule" in line)
    assert "a paper that you may not open" in line and "page" not in line
    many = [replace(one, doubts=tuple(Doubt((), "Made-up Rules", n) for n in range(1, 20))) for one in ALL]
    line, = (line for line in ask(ASKED, entries=many)[0].warnings if "special rule" in line)
    assert line.count("page ") == 3


@pytest.mark.parametrize("language", ["hi", "hinglish"])
def test_it_is_said_in_the_tongue_of_the_question(language):
    asked = {"hi": "150 वर्ग मीटर के प्लॉट पर मकान के लिए सामने कितना सेटबैक चाहिए?", "hinglish": "150 sq m ke plot par ghar ke aage kitna setback chhodna hai?"}[language]
    got, *_ = ask(asked, entries=beside(), language=language)
    assert not got.parts and any("Made-up Rules" in line and "special rule" not in line for line in got.warnings)


def test_a_near_kind_of_use_is_in_the_way_too():
    asked = "What is the minimum front setback for a guest house on a plot of 150 sq m?"
    case, wanted = case_of(asked), wish(asked, (), case_of(asked))
    assert in_the_way(Doubt(({"use": {"choice": "hotel"}},)), case, wanted) and not in_the_way(Doubt(({"use": {"choice": "school"}},)), case, wanted)


def test_bought_floor_area_is_no_rule_for_somebody_who_buys_none():
    asked = "What FAR is allowed for a house?"
    doubt = Doubt(({"kind": {"choice": "with extra"}},))
    assert not in_the_way(doubt, case_of(asked), wish(asked, (), case_of(asked)))
    asked = "Maximum FAR with purchasable FAR for a house?"
    assert in_the_way(doubt, case_of(asked), wish(asked, (), case_of(asked))) == "surely"


def test_what_is_not_certain_about_a_case_stays_open():
    steps, choices = {"plot": Step(None, D(100), None, True)}, {"use": "hotel", "kind": "basic"}
    assert could_be_for(steps, choices, ["the unit makes no sense"]) == {"plot": {"low": None, "high": "100", "with_low": True, "with_high": True}, "use": {"choice": "hotel"}}
    assert "use" not in could_be_for(steps, choices, ["it names a near kind of use only"]) and "plot" not in could_be_for(steps, choices, ["two places name two different cases (plot)"])
    assert could_be_for(steps, choices, ["two rows stand in one"]) == {}
    assert may_be(FAR, ["no word for floor area ratio stands with it"], "Ground coverage") == (FAR, "rules.ground_cover") and may_be(FAR, ["the unit makes no sense"], "Ground coverage") == (FAR,)


def test_the_list_itself_still_works_without_any_doubt():
    assert ask(ASKED, entries=List())[0].status == "answered"


def test_a_step_of_a_longer_question_keeps_it_back_too_and_the_reply_says_so():
    asked = Asked("seal", ASKED, ASKED, ASKED, "en", HERE, None, (), True, True, (("one", HERE), ("two", HERE)))
    for entries, told in ((ALL, 1), (beside(), 0)):
        model = StandModel()
        ready, mine = Ready(List(entries), Opens([hit()]), model, second_look=False), replace(asked, held_back=[])
        got = ready.beside(mine, lambda *_: Looked([]), Lock())(HERE, ASKED)
        reply = ready.in_front(mine, Reply("not_found", "en", "Nothing found."), Lock())
        assert len(got.parts) == told and any("more special rule may apply" in line for line in reply.warnings) is not bool(told)

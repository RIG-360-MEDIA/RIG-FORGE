"""A rule never goes out without what stands beside it."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.beside import beside
from forge_memory.answer.check import Part
from forge_memory.answer.companions import Companions
from forge_memory.answer.engine import Answerer
from forge_memory.answer.fits import case_of
from forge_memory.read.ask import NoAnswer
from forge_memory.search.along import Came
from test_answer import HERE, StandFinder, StandModel, hit, says

BALCONY = hit(1, "6.1 A balcony may project up to 1.2 m into the setback.\n6.2 Provided that it is not less than 2.5 m above the ground.\n6.3 No balcony shall be enclosed.")
TWO = hit(1, "The gap in front is 3 m.\nProvided that on plots above 500 sq.m the gap in front is 6 m.\nNo ramp shall be built in the gap.")


def ask(finder, model, question="How far may a balcony project?", along=None):
    return Answerer(finder, model, {}.get, along=along).answer("seal", question, HERE)


def test_the_proviso_and_the_ban_are_told_in_the_words_of_the_page():
    got = ask(StandFinder([BALCONY]), StandModel(says("Up to 1.2 m.", "A balcony may project up to 1.2 m into the setback.")))
    assert got.text.split("\n")[0] == "Up to 1.2 m." and "This belongs to the rule:" in got.text
    assert "“6.2 Provided that it is not less than 2.5 m above the ground.” (page 4)" in got.text and "No balcony shall be enclosed" in got.text


def test_what_the_answer_says_itself_is_not_told_twice():
    lines = beside("A balcony may project up to 1.2 m into the setback.", BALCONY, case_of("balcony?"), "No balcony shall be enclosed.")
    assert not any("enclosed" in line for line in lines[1:]) and len(lines) <= 2


def test_a_proviso_for_somebody_else_stays_away_and_a_ban_never_does():
    small = beside("The gap in front is 3 m.", TWO, case_of("Gap in front on my 200 sq m plot?"))
    large = beside("The gap in front is 3 m.", TWO, case_of("Gap in front on my 800 sq m plot?"))
    assert small == ["No ramp shall be built in the gap."] and len(large) == 2


def test_notes_under_a_table_belong_to_its_rows():
    table = hit(1, "| Plot area (sq.m) | Front (m) |\n|---|---|\n| 100 to 200 | 2.5 |\n| 200 to 300 | 3.0 |\n| 300 to 400 | 3.5 |\nNote: On corner plots both sides count as front.\nNo parking shall be allowed in the front.", kind="table")
    assert len(beside("| 100 to 200 | 2.5 |", table, case_of("Front gap on my 150 sq m plot?"))) == 2


def test_a_clause_elsewhere_that_points_at_the_rule_comes_along():
    other = hit(9, "Nothing in rule 6 shall apply within 9 m of a fire station.\nNo fee is due for a fence.", page=31)
    came = [Came(1, "named_by", "rule 6", other)]
    got = ask(StandFinder([hit(1, "A balcony may project up to 1.2 m.")]), StandModel(says("Up to 1.2 m.", "A balcony may project up to 1.2 m.")), along=lambda seal, ids, ask: came)
    assert "Nothing in rule 6 shall apply" in got.text and "page 31" in got.text and "fence" not in got.text


def test_the_table_that_a_rule_names_is_read_with_it():
    rule, table = hit(1, "The gap in front is as given in Table 7."), hit(7, "| Plot area (sq.m) | Front (m) |\n|---|---|\n| 100 to 200 | 2.5 |", kind="table")
    model = StandModel(says("100 to 200 sq.m: 2.5 m", "| 100 to 200 | 2.5 |", source=2))
    got = ask(StandFinder([rule]), model, "Front gap on my 150 sq m plot?", lambda seal, ids, ask: [Came(1, "names", "Table 7", table)] if 1 in ids else [])
    assert got.status == "answered" and got.parts[0].source.piece == 7


@pytest.mark.parametrize("came, words", [
    ([Came(1, "names", "Table 7", None)], "could not find"),
    ([Came(1, "names", "Table 7", hit(8, page=12), True), Came(1, "names", "Table 7", hit(9, page=40), True)], "pages 12, 40")])
def test_a_pointer_that_leads_nowhere_or_to_several_places_is_said(came, words):
    rule = "The gap in front is 3 m, more where Table 7 says so."
    got = ask(StandFinder([hit(1, rule)]), StandModel(says("3 m.", rule)), "Front gap?", lambda seal, ids, ask: came)
    assert got.status == "answered" and any("Table 7" in line and words in line for line in got.warnings)


MANY = hit(1, "(a) A shed may be 3 m high.\n(b) Its roof is of tin.\n(c) Lamps are lit at dusk.")


def test_our_model_says_which_of_the_other_sentences_belong_and_without_it_all_are_told():
    model, away = StandModel(says("3 m.", "A shed may be 3 m high.")), StandModel(says("3 m.", "A shed may be 3 m high."))
    model.belongs = [1]

    def nobody(system, question, form, **more):
        if "belongs" in form["properties"]:
            raise NoAnswer("away")
        return StandModel.ask(away, system, question, form)

    away.ask = nobody
    chosen, all_told = ask(StandFinder([MANY]), model, "How high may a shed be?"), ask(StandFinder([MANY]), away, "How high may a shed be?")
    assert "roof" in chosen.text and "Lamps" not in chosen.text
    assert "roof" in all_told.text and "Lamps" in all_told.text


def test_broken_links_never_stop_an_answer():
    def broken(seal, ids, ask):
        raise RuntimeError("no links")

    assert ask(StandFinder([BALCONY]), StandModel(says("Up to 1.2 m.", "A balcony may project up to 1.2 m into the setback.")), along=broken).status == "answered"


def test_the_program_that_counts_complete_answers():
    from forge_memory.exam.together import tried

    case = {"question": "How high may a shed be?", "heading": "Sheds", "body": MANY.body, "main": "(a) A shed may be 3 m high.", "must": ["(b) Its roof is of tin."], "need_not": ["(c) Lamps are lit at dusk."]}
    assert tried([case], None) == {"cases": 1, "complete": 1, "bans_left_out": 0, "lines": 2, "lines_not_needed": 1}


def test_at_most_six_lines_and_the_bans_first():
    from forge_memory.exam.together import page_of

    main = "(1) A shed may be 3 m high."
    body = "\n".join([main, *(f"({n}) Its part {word} is of tin." for n, word in enumerate(("roof", "wall", "door", "floor", "gutter"), 2)),
                      "(7) Provided that a shed on a corner is lower.", "(8) No shed shall be built in the front open space.", "(9) A shed is not permitted over a drain."])
    page = page_of({"heading": "Sheds", "body": body})
    parts, _ = Companions().with_them("", None, [Part(main, main, page)], case_of("How high may a shed be?"), "How high may a shed be?", "en")
    lines = [line for part in parts for line, _ in part.beside]
    assert len(lines) <= 6 and "No shed shall be built" in " ".join(lines[:3]) and "not permitted over a drain" in " ".join(lines[:3])
    assert any("Provided that" in line for line in lines[:4])

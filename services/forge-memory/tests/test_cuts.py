"""Every way to a quicker answer has its own switch, and none of them may lose a passage or let a doubtful point go unlooked."""

from __future__ import annotations

from dataclasses import replace

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer import cuts, diary
from forge_memory.answer.check import check
from forge_memory.answer.fits import case_of
from forge_memory.answer.reading import SHORT_HAND, Reader
from forge_memory.answer.sure import proved_by_code
from forge_memory.answer.talks import Timed, by_kind
from test_answer import StandModel, hit, says

RULE = "The width of a corridor in a school shall be 2.4 m."


def test_all_switches_are_off_by_themselves_and_a_slip_is_refused(monkeypatch):
    monkeypatch.delenv("FORGE_CUTS", raising=False)
    assert not any(cuts.on(name) for name in cuts.CUTS)
    monkeypatch.setenv("FORGE_CUTS", "short_hand, sure_rule")
    assert cuts.on("sure_rule") and not cuts.on("short_notes")
    monkeypatch.setenv("FORGE_CUTS", "short_hnd")
    with pytest.raises(ValueError):
        cuts.check_names()


def test_a_short_first_reading_never_ends_in_not_there(monkeypatch):
    monkeypatch.setenv("FORGE_CUTS", "short_hand")
    hits = [hit(n, f"Lamp {n} hangs in the hall.") for n in range(1, 12)] + [hit(12, RULE)]

    class LooksOnlyAtAll(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "where" in form["properties"]:
                self.saw = [*getattr(self, "saw", []), RULE in question]
                there = RULE in question
                return {"where": "", "parts": [{"source": 12, "words": RULE, "text": "2.4 m."}] if there else [], "detail": "", "verdict": "answer" if there else "not_there"}
            return super().ask(system, question, form, longest=longest)

    model = LooksOnlyAtAll()
    verdict, parts, _, _ = Reader(model).read("How wide is a corridor in a school?", "How wide is a corridor in a school?", "en", hits)
    assert SHORT_HAND < 12 and model.saw[:2] == [False, True] and verdict == "answer" and parts[0].source.piece == 12


def _sure(rule: str, text: str, question: str, **more) -> bool:
    page = replace(hit(1, rule), **more)
    parts, wrong = check([{"source": 1, "words": rule, "text": text}], [page], question)
    assert not wrong
    return proved_by_code("answer", parts, question, case_of(question))


def test_code_proves_only_the_plainest_rule():
    asked = "How wide must a corridor in a school be?"
    assert _sure(RULE, "It must be 2.4 m wide.", asked)
    assert not _sure("The width of a corridor in a school shall be 2.4 m, unless it is open on one side.", "It must be 2.4 m wide.", asked)
    assert not _sure("The width of a corridor in a school shall be 2.4 m or 3 m.", "It must be 2.4 m wide.", asked)
    assert not _sure("The width of a corridor shall be 2.4 m.", "It must be 2.4 m wide.", "How wide must a corridor in a hospital ward block be?")
    assert not _sure("| Corridor | School | 2.4 m |", "It must be 2.4 m wide.", asked)


def test_a_sure_rule_saves_the_second_look_only_with_its_switch(monkeypatch):
    asked = "How wide must a corridor in a school be?"
    talks = {}
    for name in ("", "sure_rule"):
        monkeypatch.setenv("FORGE_CUTS", name)
        pages = diary.begin()
        got = Reader(Timed(StandModel(says("It must be 2.4 m wide.", RULE)))).read(asked, asked, "en", [hit(1, RULE)])
        assert got[1], got
        talks[name] = by_kind(pages)
        assert next(one for one in pages if one["step"] == "proved by code")["sure"]
    assert "looks" in talks[""] or "missing" in talks[""] or len(talks[""]) == 2
    assert len(talks["sure_rule"]) == 1

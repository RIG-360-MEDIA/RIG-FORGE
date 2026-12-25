"""Every way to a quicker answer has its own switch, and none of them may lose a passage or let a doubtful point go unlooked."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer import cuts, diary
from forge_memory.answer.reading import Reader
from forge_memory.answer.talks import Timed, by_kind
from test_answer import StandModel, hit, says

RULE = "The width of a corridor in a school shall be 2.4 m."


def test_all_switches_are_off_by_themselves_and_a_slip_is_refused(monkeypatch):
    monkeypatch.delenv("FORGE_CUTS", raising=False)
    assert not any(cuts.on(name) for name in cuts.CUTS)
    monkeypatch.setenv("FORGE_CUTS", "short_hand, tries_together")
    assert cuts.on("tries_together") and not cuts.on("short_notes")
    monkeypatch.setenv("FORGE_CUTS", "short_hnd")
    with pytest.raises(ValueError):
        cuts.check_names()


def test_a_short_first_reading_never_ends_in_not_there(monkeypatch):
    monkeypatch.setenv("FORGE_CUTS", "short_hand")
    lamps = " ".join(f"Lamp {n} hangs in the hall." for n in range(400))
    hits = [hit(n, lamps) for n in range(1, 12)] + [hit(12, f"{lamps} {RULE}")]

    class LooksOnlyAtMore(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "where" in form["properties"]:
                self.saw = [*getattr(self, "saw", []), len(question)]
                there = len(question) > 1.2 * self.saw[0]  # it finds the rule only when it is handed more than the first time
                return {"where": "", "parts": [{"source": 12, "words": RULE, "text": "2.4 m."}] if there else [], "detail": "", "verdict": "answer" if there else "not_there"}
            return super().ask(system, question, form, longest=longest)

    model = LooksOnlyAtMore()
    verdict, parts, _, _ = Reader(model).read("How wide is a corridor in a school?", "How wide is a corridor in a school?", "en", hits)
    assert model.saw[0] <= 28000 < model.saw[1] and verdict == "answer" and parts[0].source.piece == 12


def test_closer_readings_side_by_side_choose_the_same_one(monkeypatch):
    hits = [hit(n, f"Lamp {n} hangs in the hall.") for n in range(1, 7)] + [hit(7, RULE)]
    asked, got = "How wide is a corridor in a school?", []

    class OverlooksAmongMany(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "where" in form["properties"]:
                there = RULE in question and "Lamp" not in question
                return {"where": "", "parts": [{"source": 1, "words": RULE, "text": "2.4 m."}] if there else [], "detail": "", "verdict": "answer" if there else "not_there"}
            return super().ask(system, question, form, longest=longest)

    for name in ("", "tries_together"):
        monkeypatch.setenv("FORGE_CUTS", name)
        got.append(Reader(OverlooksAmongMany()).read(asked, asked, "en", hits)[:3])
    assert got[0] == got[1] and got[0][0] == "answer"


def test_every_talk_is_written_down_with_its_time():
    asked, pages = "How wide must a corridor in a school be?", diary.begin()
    Reader(Timed(StandModel(says("It must be 2.4 m wide.", RULE)))).read(asked, asked, "en", [hit(1, RULE)])
    assert by_kind(pages)["where"][0] == 1 and len(by_kind(pages)) == 2

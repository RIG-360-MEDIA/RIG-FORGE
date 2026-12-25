"""The page was open and it still said "not there": what our model gets to read, and what the steps say afterwards."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer
from forge_memory.answer.shorten import LEFT_OUT, shorten
from forge_memory.answer.sources import ALL_SOURCES, all_sources
from forge_memory.exam.causes import cause, causes
from test_answer import HERE, StandFinder, StandModel, hit, says

FILL = "\n".join(f"{n}. The clerk keeps book number {n} of the register in the office of the town." for n in range(1, 120))
LAST = "120. A cellar may be 4.2 m high.\nProvided that it has two ways out."
NOTHING = {"verdict": "not_there", "detail": "", "parts": []}


def test_the_last_lines_of_a_long_passage_stay_when_they_speak_of_the_thing():
    short = shorten(f"{FILL}\n{LAST}", 1200, {}, "How high may a cellar be?")
    assert "cellar may be 4.2 m high" in short and "two ways out" in short and LEFT_OUT in short and len(short) <= 1200


def test_a_short_passage_is_never_touched():
    assert shorten(LAST, 1200, {}, "cellar") == LAST


def test_a_passage_with_a_table_and_long_text_keeps_the_text_too():
    body = f"| a | b |\n|---|---|\n| 1 | 2 |\n{FILL}\n{LAST}"
    assert "4.2 m high" in shorten(body, 1500, {}, "height of a cellar")


def test_all_passages_together_stay_within_the_room_and_keep_the_deciding_lines():
    hits = [hit(n, f"{FILL}\n{LAST}") for n in range(1, 15)]
    text = all_sources(hits, {}, "How high may a cellar be?")
    assert len(text) <= ALL_SOURCES * 1.05 and text.count("4.2 m high") == 14


def test_few_long_passages_are_read_in_full():
    assert LEFT_OUT not in all_sources([hit(1, f"{FILL}\n{LAST}")], {}, "stairs")


def ask(model, *hits):
    return Answerer(StandFinder(list(hits)), model, {}.get).answer("seal", "How high may a cellar be?", HERE)


def test_not_there_is_not_believed_while_a_passage_speaks_of_all_that_is_asked():
    others = [hit(n, f"{n}. Lamps are lit at dusk.") for n in range(2, 9)]
    model = StandModel(NOTHING, NOTHING, says("Up to 4.2 m.", "A cellar may be 4.2 m high."))
    got = ask(model, *others, hit(1, "A cellar may be 4.2 m high."))
    assert got.status == "answered" and "[2]" not in model.seen[-1]


def test_the_steps_are_kept_with_the_answer_and_never_shown():
    got = ask(StandModel(says("Up to 5 m.", "A cellar may be 4.2 m high.")), hit(1, "A cellar may be 4.2 m high."))
    steps = [one["step"] for one in got.diary]
    assert steps[:2] == ["asked", "understood"] and "read" in steps and "diary" not in repr(got)
    read = [one for one in got.diary if one["step"] == "read"][0]
    assert read["handed"][0]["page"] == 4 and read["wrong"] and "4.2 m high" in read["sources"]


QUESTION = {"id": "x1", "kind": "plain", "state": "Sample State", "town": "", "papers": ["f1"], "pages": [4], "must_say": ["4.2"], "proof_words": "A cellar may be 4.2 m high"}


def read(sources="A cellar may be 4.2 m high.", page=4, parts=(), wrong=()):
    return {"step": "read", "handed": [{"paper": "f1", "page": page}], "sources": sources, "raw": {"parts": list(parts)}, "wrong": list(wrong)}


@pytest.mark.parametrize("status, steps, name", [
    ("not_found", [{"step": "understood", "place": "Other State"}, read(page=9)], "place"),
    ("not_found", [{"step": "understood", "place": "Sample State"}, read(page=9)], "search"),
    ("not_found", [read("A cellar (… left out …)")], "cut"),
    ("not_found", [read()], "overlooked"),
    ("not_found", [read(parts=[{"text": "4.2 m", "words": "4.2 m"}], wrong=["no"])], "check"),
    ("not_found", [read(), {"step": "second look", "points": [{"text": "4.2 m", "words": "", "dropped": True}]}], "look"),
    ("answered", [read()], "reading"), ("ask", [read()], "asked_back")])
def test_every_wrong_answer_has_one_cause(status, steps, name):
    assert cause(QUESTION, {"id": "x1", "status": status, "good": False}, steps) == name


def test_right_answers_and_traps_need_no_cause():
    questions = [QUESTION, {**QUESTION, "id": "x2"}, {**QUESTION, "id": "x3", "kind": "not_there"}]
    marks = {n: {"id": n, "status": "not_found", "good": n == "x2"} for n in ("x1", "x2", "x3")}
    assert causes(questions, marks, {n: [read()] for n in marks}) == {"x1": "overlooked"}

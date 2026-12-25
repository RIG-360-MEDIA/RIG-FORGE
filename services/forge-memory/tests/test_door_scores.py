"""The file of the states page: the newest day of each state counts, practice does not, and it reads as the page expects."""

from __future__ import annotations

import json

import pytest

from forge_memory.door.scores_file import main, scores
from forge_memory.door.states import _tested


def row(state, asked, right, wrong, date, **more):
    return {"state": state, "asked": asked, "right": right, "wrong": wrong, "date": date, **more}


def test_newest_day_counts_practice_does_not_and_gaps_stay():
    out = scores([row("Alpha", 10, 9, 1, "2026-05-01"), row("Alpha", 5, 5, 0, "2026-06-01"), row("Alpha", 5, 4, 1, "2026-06-01"),
                  row("Beta", 5, 5, 0, "2026-06-01", practice=True)], {"Beta": {"gaps": ["fire rules"], "right": 1, "asked": 1}})
    assert out["Alpha"] == {"asked": 10, "right": 9, "dangerous": 1, "when": "2026-06-01"}
    assert out["Beta"] == {"gaps": ["fire rules"]} and _tested(out["Beta"]) is None
    assert _tested(out["Alpha"]) == {"right": 9, "asked": 10, "dangerous": 1, "when": "2026-06-01"}
    with pytest.raises(ValueError):
        scores([row("Alpha", 1, 2, 0, "2026-06-01")], {})


def test_an_exam_and_its_marks(tmp_path):
    questions, marks, out = tmp_path / "q.jsonl", tmp_path / "m.jsonl", tmp_path / "states.json"
    questions.write_text("\n".join(json.dumps(q) for q in [{"id": "1", "state": "Town, Alpha"}, {"id": "2", "state": "Alpha"}, {"id": "3", "state": ""}]))
    marks.write_text("\n".join(json.dumps({"mark": {"id": i, "good": good, "dangerous": not good}}) for i, good in (("1", True), ("2", False), ("3", True))))
    assert main(["--out", str(out), "--exam", str(questions), str(marks)]) == 0
    told = json.loads(out.read_text())
    assert (told["Alpha"]["asked"], told["Alpha"]["right"], told["Alpha"]["dangerous"]) == (2, 1, 1)

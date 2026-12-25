"""The states page and the changed rules, on a made-up list of places: without a result a state is "not tested yet"."""

from __future__ import annotations

import json

from forge_memory.answer.known import Known
from forge_memory.door.states import rules_used, states_of
from forge_memory.search.found import Hit


def places():
    by_id = {1: ("India", None, 3), 2: ("Alpha", 1, 2), 3: ("Alpha Town", 2, 4), 4: ("Beta", 1, 0)}
    made = Known.__new__(Known)
    object.__setattr__(made, "by_id", by_id)
    return made


def test_each_state_with_papers_score_and_gaps(tmp_path, monkeypatch):
    monkeypatch.setattr(Known, "inside", lambda self, number: {n: n for n, (_, up, _) in self.by_id.items() if n == number or up == number})
    file = tmp_path / "states.json"
    file.write_text(json.dumps({"Alpha": {"right": 45, "asked": 50, "dangerous": 0, "when": "2026-06-01", "gaps": ["fire rules missing"]}, "Beta": {"right": 1}}))
    alpha, beta = states_of(places(), file)
    assert alpha == {"name": "Alpha", "papers": 6, "score": {"right": 45, "asked": 50, "dangerous": 0, "when": "2026-06-01"}, "gaps": ["fire rules missing"]}
    assert beta["score"] is None and beta["gaps"] == ["no papers in the library"]
    assert all(one["score"] is None for one in states_of(places(), None))


def test_only_rules_are_remembered_for_later():
    assert rules_used(None, "seal", []) is None
    office = Hit.__new__(Hit)
    object.__setattr__(office, "origin", "office")
    object.__setattr__(office, "piece", 5)
    assert rules_used(None, "seal", [office]) is None

"""Every talk with our model is written into the diary with its time, so that nobody has to guess where the seconds go."""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from typing import Any

from ..read.ask import Model
from .diary import note


class Timed:
    def __init__(self, model: Model) -> None:
        self.model, self.name = model, model.name

    def ask(self, system: str, question: str, form: dict[str, Any], *, longest: int = 1500) -> dict[str, Any]:
        begun, out = time.monotonic(), None
        try:
            out = self.model.ask(system, question, form, longest=longest)
            return out
        finally:  # kind: the first field of the form, "where" for a reading, "looks" for a second look
            note("talk", kind=form["required"][0], seconds=round(time.monotonic() - begun, 2), handed=len(system) + len(question), wrote=len(str(out)) if out is not None else 0)


def by_kind(diary: Sequence[Mapping[str, Any]]) -> dict[str, list[float]]:
    """How many talks of each kind, and their seconds together."""
    out: dict[str, list[float]] = {}
    for one in diary:
        if one["step"] == "talk":
            count, seconds = out.get(one["kind"], [0, 0.0])
            out[one["kind"]] = [count + 1, round(seconds + one["seconds"], 2)]
    return out

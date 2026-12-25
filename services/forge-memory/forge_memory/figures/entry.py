"""One entry: a figure, its unit and printed words, the case it counts for, and the cell or sentence that proves it."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Any

from .doubt import could_be_for, may_be
from .steps import Step, as_range


@dataclass(frozen=True)
class Entry:
    type: str
    num: Decimal
    unit: str  # as the page prints it: 10 ft stays 10 ft
    printed: str
    direction: str
    piece: int
    row: int | None = None
    col: int | None = None
    steps: Mapping[str, Step] = field(default_factory=dict)  # plot, road, height ...: sq m or m
    choices: Mapping[str, str] = field(default_factory=dict)  # use, zone, old_new, kind
    row_words: str = ""
    col_words: str = ""
    per: Decimal | None = None
    per_what: str = ""
    why: tuple[str, ...] = ()  # what speaks against it. Empty: ready
    chain: int = 0
    proof_piece: int | None = None  # a later paper that changed the figure
    changed_by: tuple[int, ...] = ()

    @property
    def case_words(self) -> str:
        """The chosen conditions in one line. Two entries of one kind with the same line and steps that overlap must say the same."""
        return ";".join([*(f"{name}={value}" for name, value in sorted(self.choices.items())), *([f"per={self.per or ''} {self.per_what}"] if self.per_what else [])])

    def because(self, *why: str) -> Entry:
        return replace(self, why=tuple(sorted({*self.why, *filter(None, why)})))

    def case(self) -> dict[str, dict[str, str]]:
        return {**{name: {"rng": as_range(step)} for name, step in sorted(self.steps.items())}, **{name: {"choice": value} for name, value in sorted(self.choices.items())}}

    def sign(self) -> str:
        """The same cell read the same way."""
        told = [self.type, format(self.num.normalize(), "f"), self.unit, self.printed, self.piece, self.row, self.col, self.proof_piece, self.case(), str(self.per or ""), self.per_what]
        return hashlib.sha256(json.dumps(told, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:32]

    def as_json(self, ground: Mapping[str, Any]) -> dict[str, Any]:
        """For save_figures (law/0034). ground: place, days and proof pages, as the library says them."""
        proof = self.proof_piece or self.piece
        return {"type": self.type, "place": ground["place"], "num": format(self.num, "f"), "unit": self.unit, "printed": self.printed, "from": ground["from"], "to": ground["to"],
                "proof_hash": ground["proofs"][proof][0], "page": ground["proofs"][proof][1], "clause": ground.get("clause"), "case": self.case(), "run_piece": self.piece, "proof_piece": proof,
                "row": self.row, "col": self.col, "row_words": self.row_words, "col_words": self.col_words, "direction": self.direction, "per": None if self.per is None else format(self.per, "f"),
                "per_what": self.per_what, "case_words": self.case_words, "why": list(self.why), "about": list(may_be(self.type, self.why, self.col_words or self.row_words)),
                "cases": [could_be_for(self.steps, self.choices, self.why)], "changed_by": list(self.changed_by), "sign": self.sign()}

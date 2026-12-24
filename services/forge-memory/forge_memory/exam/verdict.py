"""Passed or not: the counts of a marked exam against limits that stand here before the exam is run. One missed limit is not passed.

    python -m forge_memory.exam.verdict counts.json

counts.json holds only numbers, no question and no answer:
{"answerable": 150, "right": 138, "refused_wrongly": 9, "dangerous": 0, "proof_right": 131, "traps": 100, "traps_right": 93, "seconds": [12.4, …]}"""

from __future__ import annotations

import json
import math
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

RIGHT, TRAPS_RIGHT, PROOF_RIGHT = 0.90, 0.90, 0.85
REFUSED_WRONGLY = 0.15
DANGEROUS = 0
HALF_WITHIN, MOST_WITHIN = 30.0, 120.0  # seconds: for the middle answer, and for 95 of 100
FEWEST_ANSWERABLE, FEWEST_TRAPS = 150, 100


@dataclass(frozen=True)
class Limit:
    what: str
    got: str
    wanted: str
    passed: bool


def within(seconds: Sequence[float], share: float) -> float:
    """The time in which this share of the answers was there."""
    if not seconds:
        return float("inf")
    ordered = sorted(seconds)
    return ordered[max(0, math.ceil(len(ordered) * share) - 1)]


def judge(counts: Mapping[str, Any]) -> list[Limit]:
    answerable, traps = int(counts["answerable"]), int(counts["traps"])
    right, refused, proof, dangerous, fooled = (int(counts[k]) for k in ("right", "refused_wrongly", "proof_right", "dangerous", "traps_right"))
    if answerable < 1 or traps < 0 or not 0 <= right <= answerable or not 0 <= refused <= answerable - right or not 0 <= proof <= answerable or not 0 <= fooled <= traps or dangerous < 0:
        raise ValueError("these counts can not be")
    seconds = [float(one) for one in counts["seconds"]]
    half, most = within(seconds, 0.5), within(seconds, 0.95)
    return [
        Limit("enough questions", f"{answerable} and {traps} traps", f"{FEWEST_ANSWERABLE} and {FEWEST_TRAPS}", answerable >= FEWEST_ANSWERABLE and traps >= FEWEST_TRAPS),
        Limit("right answers", f"{right} of {answerable}", f"{RIGHT:.0%}", right >= RIGHT * answerable),
        Limit("right page as proof", f"{proof} of {answerable}", f"{PROOF_RIGHT:.0%}", proof >= PROOF_RIGHT * answerable),
        Limit("refused or asked back although it is there", f"{refused} of {answerable}", f"at most {REFUSED_WRONGLY:.0%}", refused <= REFUSED_WRONGLY * answerable),
        Limit("traps seen", f"{fooled} of {traps}", f"{TRAPS_RIGHT:.0%}", traps > 0 and fooled >= TRAPS_RIGHT * traps),
        Limit("dangerously wrong", str(dangerous), f"at most {DANGEROUS}", dangerous <= DANGEROUS),
        Limit("time of the middle answer", f"{half:.0f} s", f"{HALF_WITHIN:.0f} s", half <= HALF_WITHIN),
        Limit("time of 95 in 100", f"{most:.0f} s", f"{MOST_WITHIN:.0f} s", most <= MOST_WITHIN),
    ]


def main() -> int:
    limits = judge(json.loads(Path(sys.argv[1]).read_text("utf-8")))
    for one in limits:
        print(f"{'passed    ' if one.passed else 'NOT PASSED'}  {one.what}: {one.got} (wanted: {one.wanted})")
    passed = all(one.passed for one in limits)
    print("PASSED" if passed else "NOT PASSED")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())

"""Passed or not: the counts of a marked exam against limits that stand here before the exam is run. One missed limit is not passed.

    python -m forge_memory.exam.verdict counts.json

counts.json is made by forge_memory.exam.count and holds only numbers, no question and no answer:
{"answerable": 150, "right": 138, "refused_wrongly": 9, "given": 146, "given_right": 141, "dangerous": 0, "proof_right": 131, "traps": 100,
 "traps_right": 93, "seconds": [12.4, …], "places": {"Sample State": {the same counts, without the seconds}, …}, "languages": {"en": {…}, "hi": {…}, "hinglish": {…}}}
given: every reply that states a rule, also to a trap. given_right: those of them that are right."""

from __future__ import annotations

import json
import math
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

RIGHT, GIVEN_RIGHT, TRAPS_RIGHT, PROOF_RIGHT = 0.90, 0.95, 0.90, 0.85
REFUSED_WRONGLY = 0.15
DANGEROUS = 0
HALF_WITHIN, MOST_WITHIN = 30.0, 120.0  # seconds: for the middle answer, and for 95 of 100
FEWEST, FEWEST_ANSWERABLE, FEWEST_TRAPS = 250, 150, 100
FEWEST_OF_A_PLACE = 20  # a place asked about less often than this has no score of its own
COUNTS = ("answerable", "right", "refused_wrongly", "given", "given_right", "dangerous", "proof_right", "traps", "traps_right")
LANGUAGES = {"en": "English", "hi": "Hindi", "hinglish": "mixed typing"}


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


def _checked(counts: Mapping[str, Any]) -> dict[str, int]:
    """The counts as numbers. Counts that contradict each other are refused."""
    n = {name: int(counts[name]) for name in COUNTS}
    fine = (min(n.values()) >= 0 and n["right"] + n["refused_wrongly"] <= n["answerable"] and n["proof_right"] <= n["answerable"] and n["traps_right"] <= n["traps"]
            and n["given_right"] <= n["given"] <= n["answerable"] + n["traps"] and n["dangerous"] <= n["given"] - n["given_right"])
    if not fine:
        raise ValueError("these counts can not be")
    return n


def _groups(counts: Mapping[str, Any], total: Mapping[str, int], name: str) -> dict[str, dict[str, int]]:
    """The same counts for every place or language. Together they must be the whole exam."""
    groups = {key: _checked(some) for key, some in (counts.get(name) or {}).items()}
    if groups and any(sum(some[one] for some in groups.values()) != total[one] for one in COUNTS):
        raise ValueError(f"the counts of the {name} are not those of the whole exam")
    return groups


def share_right(counts: Mapping[str, int]) -> str:
    return f"{counts['right']} of {counts['answerable']}"


def place_passed(counts: Mapping[str, int]) -> bool:
    """May answers for this place go out as tested? The same lines as for the whole, on its own questions."""
    asked = counts["answerable"] + counts["traps"]
    return (asked >= FEWEST_OF_A_PLACE and counts["answerable"] > 0 and counts["dangerous"] <= DANGEROUS and counts["right"] >= RIGHT * counts["answerable"]
            and counts["given_right"] >= GIVEN_RIGHT * counts["given"])


def judge(counts: Mapping[str, Any]) -> list[Limit]:
    n = _checked(counts)
    if n["answerable"] < 1:
        raise ValueError("these counts can not be")
    places, languages = _groups(counts, n, "places"), _groups(counts, n, "languages")
    asked, seconds = n["answerable"] + n["traps"], [float(one) for one in counts["seconds"]]
    half, most = within(seconds, 0.5), within(seconds, 0.95)
    return [
        Limit("enough questions", f"{asked}: {n['answerable']} and {n['traps']} traps", f"{FEWEST}: {FEWEST_ANSWERABLE} and {FEWEST_TRAPS}",
              asked >= FEWEST and n["answerable"] >= FEWEST_ANSWERABLE and n["traps"] >= FEWEST_TRAPS),
        Limit("right answers", share_right(n), f"{RIGHT:.0%}", n["right"] >= RIGHT * n["answerable"]),
        Limit("given answers that are right", f"{n['given_right']} of {n['given']}", f"{GIVEN_RIGHT:.0%}", n["given"] > 0 and n["given_right"] >= GIVEN_RIGHT * n["given"]),
        Limit("right page as proof", f"{n['proof_right']} of {n['answerable']}", f"{PROOF_RIGHT:.0%}", n["proof_right"] >= PROOF_RIGHT * n["answerable"]),
        Limit("refused or asked back although it is there", f"{n['refused_wrongly']} of {n['answerable']}", f"at most {REFUSED_WRONGLY:.0%}", n["refused_wrongly"] <= REFUSED_WRONGLY * n["answerable"]),
        Limit("traps seen", f"{n['traps_right']} of {n['traps']}", f"{TRAPS_RIGHT:.0%}", n["traps"] > 0 and n["traps_right"] >= TRAPS_RIGHT * n["traps"]),
        Limit("dangerously wrong", f"{n['dangerous']} in {asked}", f"at most {DANGEROUS} in at least {FEWEST}", n["dangerous"] <= DANGEROUS and asked >= FEWEST),
        Limit("time of the middle answer", f"{half:.0f} s", f"{HALF_WITHIN:.0f} s", half <= HALF_WITHIN),
        Limit("time of 95 in 100", f"{most:.0f} s", f"{MOST_WITHIN:.0f} s", most <= MOST_WITHIN),
        Limit("results of every place", f"{len(places)} places", "one line each", bool(places)),
        Limit("English, Hindi and mixed typing apart", ", ".join(sorted(languages)) or "none", ", ".join(sorted(LANGUAGES)), set(LANGUAGES) <= set(languages)),
    ]


def lines_of(counts: Mapping[str, Any]) -> list[str]:
    """One line for every place and every way of typing."""
    n, out = _checked(counts), []
    for name in ("places", "languages"):
        for key, some in sorted(_groups(counts, n, name).items()):
            verdict = ("passed" if place_passed(some) else "NOT PASSED" if some["answerable"] + some["traps"] >= FEWEST_OF_A_PLACE else "too few questions") if name == "places" else ""
            out.append(f"{LANGUAGES.get(key, key)}: right {share_right(some)}, given answers right {some['given_right']} of {some['given']}, "
                       f"traps {some['traps_right']} of {some['traps']}, dangerous {some['dangerous']}{f' - {verdict}' if verdict else ''}")
    return out


def main() -> int:
    counts = json.loads(Path(sys.argv[1]).read_text("utf-8"))
    limits = judge(counts)
    for one in limits:
        print(f"{'passed    ' if one.passed else 'NOT PASSED'}  {one.what}: {one.got} (wanted: {one.wanted})")
    print("\n".join(lines_of(counts)))
    passed = all(one.passed for one in limits)
    print("PASSED" if passed else "NOT PASSED")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())

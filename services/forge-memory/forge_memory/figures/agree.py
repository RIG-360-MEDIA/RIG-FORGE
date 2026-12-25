"""What only shows when all entries of a paper lie side by side: steps with a hole or an overlap, and two copies of a rule that do not say the same."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import replace
from decimal import Decimal

from .amount import in_unit_of_its_type
from .case import RANGES
from .entry import Entry
from .steps import Step, misfits

TWO_FIGURES = "the paper gives two figures for this case"
OVERLAPS, HOLE = "its step overlaps another one", "there is a hole between its step and the next one"
# An entry whose case or name is in doubt says nothing against another one: it may be a rule for somebody else. With one of these reasons only, it still speaks of the same case.
CASE_IS_CLEAR = {OVERLAPS, HOLE, TWO_FIGURES, "a note belongs to the figure", "a note under the table speaks of this column", "a later paper may change it, that is not certain"}


def value_of(entry: Entry) -> Decimal:
    return in_unit_of_its_type(entry.num, entry.unit, entry.type)


def _overlap(one: Step | None, two: Step | None) -> bool:
    if one is None or two is None:  # nothing said: it counts for all
        return True
    for low, high in ((one, two), (two, one)):
        if low.low is not None and high.high is not None and (low.low > high.high or low.low == high.high and not (low.with_low and high.with_high)):
            return False
    return True


def same_case(one: Entry, two: Entry) -> bool:
    return one.type == two.type and one.case_words == two.case_words and all(_overlap(one.steps.get(what), two.steps.get(what)) for what in RANGES)


def steps_fit(entries: Sequence[Entry], empty: Sequence[Entry] = ()) -> list[Entry]:
    """A bigger plot has its figure too: the steps of one table, with everything else the same, lie one against the other. empty: cases whose cell holds no figure."""
    out, there = list(entries), [*entries, *empty]
    for what in RANGES:
        groups: dict[tuple[object, ...], list[int]] = defaultdict(list)
        for n, one in enumerate(there):
            if what in one.steps:
                rest = tuple(sorted((name, step.low, step.high) for name, step in one.steps.items() if name != what))
                groups[one.type, one.chain, one.piece if not one.chain else 0, tuple(sorted(one.choices.items())), rest].append(n)
        for numbers in groups.values():
            for k, why in misfits([there[n].steps[what] for n in numbers]).items():
                if numbers[k] < len(out):
                    out[numbers[k]] = out[numbers[k]].because(why)
    return out


def copies_agree(entries: Sequence[Entry]) -> list[Entry]:
    """The same rule stands in the text and in an annexure: both must say the same, or neither is ready."""
    out = list(entries)
    kinds: dict[tuple[str, str], list[int]] = defaultdict(list)
    for n, one in enumerate(entries):
        if set(one.why) <= CASE_IS_CLEAR:
            kinds[one.type, one.case_words].append(n)
    for numbers in kinds.values():
        for i, a in enumerate(numbers):
            for b in numbers[i + 1:]:
                if value_of(entries[a]) != value_of(entries[b]) and same_case(entries[a], entries[b]):
                    out[a], out[b] = out[a].because(TWO_FIGURES), out[b].because(TWO_FIGURES)
    return out


def once(entries: Sequence[Entry]) -> list[Entry]:
    """The same cell read to the same entry twice is one entry."""
    return list({one.sign(): one for one in entries}.values())


def printed_there(entries: Sequence[Entry], pages: dict[int, str]) -> list[Entry]:
    """The words of the figure must stand in the passage as the library keeps it: the first reading of the page, not only the second one."""
    def bare(text: str) -> str:
        return " ".join(text.split())

    known = {piece: bare(body) for piece, body in pages.items()}
    return [one if bare(one.printed) in known.get(one.proof_piece or one.piece, "") else replace(one.because("the first reading of the page has other words there")) for one in entries]

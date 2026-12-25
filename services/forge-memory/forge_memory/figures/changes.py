"""What later papers do to a table or a clause. Only a change that surely belongs to it (law/0030) is worked in, and only when its words leave no choice."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any

from ..answer.measures import _measures
from .amount import odd
from .entry import Entry
from .steps import FIGURE, number, plain

_Q = r"[\"“”„‟'‘’]{1,2}"
_THING = r"(?:words?|figures?|numerals?|numbers?|letters?|expressions?|entry|entries|brackets?|and|,|\s)+"
# "for the figure "3.0" the figure "2.5" shall be substituted"; "अंक "3.0" के स्थान पर "2.5" प्रतिस्थापित"
SWAP = re.compile(rf"\bfor\s+(?:the\s+)?(?:existing\s+)?{_THING}{_Q}(?P<old>[^\"“”„‟]{{1,40}}?){_Q}[\s,;:]*(?:the\s+)?(?:following\s+)?(?:{_THING})?{_Q}(?P<new>[^\"“”„‟]{{1,40}}?){_Q}[\s,]*(?:shall|be|is|are|stand|may|\s)*\s*(?:substituted|replaced|read)"
                  rf"|{_Q}(?P<hold>[^\"“”„‟]{{1,40}}?){_Q}\s*(?:के\s+)?(?:स्थान|बदले)\s*(?:पर|में)[^\"“”„‟]{{0,40}}{_Q}(?P<hnew>[^\"“”„‟]{{1,40}}?){_Q}[^\"“”„‟]{{0,40}}(?:प्रतिस्थापित|रखा|पढ़ा|स्थापित)", re.I)
MAYBE, ADDED, UNCLEAR_CHANGE = "a later paper may change it, that is not certain", "a later paper adds something to it", "a later paper changes it, and the program can not work that in for certain"
GONE = "replaced by a later paper"


@dataclass(frozen=True)
class Later:
    """gone: the whole passage counts no more. why: what keeps every entry from being ready. swaps: one printed figure for another, and the passage that says so."""

    gone: bool = False
    why: tuple[str, ...] = ()
    swaps: tuple[tuple[str, str, int], ...] = ()


def swaps_in(text: str) -> list[tuple[str, str]]:
    return [((hit["old"] or hit["hold"]).strip(), (hit["new"] or hit["hnew"]).strip()) for hit in SWAP.finditer(plain(text))]


def later(changes: Sequence[Mapping[str, Any]], words: Mapping[int, str]) -> Later:
    """changes: from figure_grounds. words: the changing passages."""
    why: list[str] = []
    swaps: list[tuple[str, str, int]] = []
    for one in changes:
        if not one["sure"]:
            why.append(MAYBE)
            continue
        text, action = words.get(one["piece"], ""), one["action"]
        found = swaps_in(text)
        if found and action in ("replace", "change", None):
            swaps += [(old, new, one["piece"]) for old, new in found]
        elif action in ("replace", "delete", "new_text"):
            return Later(gone=True)  # its new text is a passage of its own and is read there
        else:
            why.append(ADDED if action == "insert" else UNCLEAR_CHANGE)
    return Later(False, tuple(dict.fromkeys(why)), tuple(swaps))


def _is_figure(text: str) -> bool:
    return len(FIGURE.findall(plain(text))) == 1 and number(FIGURE.findall(plain(text))[0]) is not None


def worked_in(entries: Sequence[Entry], what: Later) -> list[Entry]:
    """Every swap must hit exactly one printed figure of the passage. If it hits none or several, or changes a word of the case, nothing of the passage is ready."""
    out = [one.because(*what.why) for one in entries]
    for old, new, piece in what.swaps:
        cells = {(one.row, one.col) for one in out if _is_figure(old) and FIGURE.findall(plain(one.printed)) == FIGURE.findall(plain(old))}
        units = {unit for text in (old, new) for *_, unit in _measures(text) if unit}
        if len(cells) != 1 or not _is_figure(new) or units - {one.unit for one in out if (one.row, one.col) in cells} or len({swap[:1] for swap in what.swaps}) < len(what.swaps):
            return [one.because(UNCLEAR_CHANGE) for one in entries]
        spot = next(iter(cells))
        value = number(FIGURE.findall(plain(new))[0])
        assert value is not None
        out = [replace(one, num=value, printed=new, proof_piece=piece, changed_by=(piece,)).because(odd(value, one.unit, one.type)) if (one.row, one.col) == spot else one for one in out]
    return out

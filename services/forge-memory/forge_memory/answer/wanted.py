"""Does a question ask for one of the ready figures, and which entry is for exactly this case? Decided by code alone: an entry that needs something the person did not say is
never told, the missing thing is asked for."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from ..figures.named import sisters_in
from ..figures.subjects import COVER, COVER_WORDS, EXTRA, FAR, FAR_WORDS, FRONT, GAP, GAPS, HEIGHT, PARKING, PARKING_SHARE, REAR, SIDE, sides_named
from ..search.figures import ReadyFigure
from .fits import Case, _values
from .uses import suits, wider

ASKS = re.compile(r"\b(?:how\s+(?:much|many|high|tall|wide|far|big)|what|which|minimum|maximum|max|min|required?|needed?|allowed|permissible|permitted|limit|tell|give|kitn[aeiou]\w*|kya|chahiye|batao|bataiye|chhod\w*|chod\w*)\b"
                  r"|कितन|क्या|न्यूनतम|अधिकतम|चाहिए|छोड़|छोड़|बताए|बताओ|\?", re.I)
HINGLISH = {FRONT: re.compile(r"\b(?:aage|agey|saa?mne|front)\b", re.I), REAR: re.compile(r"\b(?:pee?chh?e|piche|rear)\b", re.I), SIDE: re.compile(r"\b(?:bagal|side|sides)\b", re.I)}
LEAVE_FREE = re.compile(r"\b(?:khul[ai]|khali|jagah|chhod\w*|chod\w*|doori|gap)\b", re.I)
HOW_HIGH = re.compile(r"\b(?:building\s+height|height\s+(?:of\s+(?:a|the|my|an)?\s*(?:\w+\s+){0,3}(?:building|house|hotel|school|hospital|tower)|limit|allowed|permitted|permissible)|(?:max\w*|permissible|allowed)\s+(?:building\s+)?height|how\s+(?:high|tall))\b"
                      r"|\bkitn[iae]\s+(?:oonch\w*|unch\w*|height)|(?:भवन|इमारत|मकान)\s+की\s+(?:अधिकतम\s+)?(?:ऊँचाई|ऊंचाई)|अधिकतम\s+(?:ऊँचाई|ऊंचाई)|कितनी\s+(?:ऊँचाई|ऊंचाई)", re.I)
HOW_MANY_CARS = re.compile(r"\b(?:how\s+many|number\s+of|kitn[iae])\s+(?:\w+\s+){0,2}(?:parking|car|ecs)|\bparking\s+(?:spaces?|requirement|places?|norms?|standard|required|needed)|\becs\b|\bparking\b.{0,30}\b(?:chahiye|required|needed)|कितनी\s+(?:\S+\s+)?पार्किंग|पार्किंग\s+(?:चाहिए|कितनी)", re.I)
# Things that stand in a gap, or have a height or an area of their own: the ready figures are for the building itself.
OTHER_THING = re.compile(
    r"\b(?:in|within|into|inside|over)\s+(?:the\s+|my\s+)?(?:\w+\s+)?(?:set\s?-?backs?|open\s+space|margins?|gap)\b|\b(?:projection|balcon\w*|chh?ajj?a|canop\w*|porch|stair\w*|ramp\w*|lifts?|basement\w*|compound|boundary|"
    r"fence|gate|guard\s+room|room|kitchen|toilet|bath\w*|parapet|plinth|ceiling|storey\s+height|floor\s+height|door|window|corridor|passage|shaft|courtyard|mezzanine|loft|garage|swimming|tank|tree|hoarding|sign\w*|antenna|"
    r"aisle|driveway|parking\s+(?:bay|slot|space)\s+size|size\s+of\s+(?:a\s+)?(?:car|parking)|fees?|charges?|penalt\w*|fine|compound(?:ing|able)|deviation|relax\w*|toleran\w*)\b"
    r"|छज्जा|बालकनी|सीढ़ी|सीढ़ी|रैंप|लिफ्ट|तहखान|बेसमेंट|चारदीवारी|कमर[ाे]|शुल्क|जुर्माना|शमन|सेटबैक\s+में", re.I)
GIVEN = re.compile(r"\W{0,3}(?:(?:is|of|hai|=|:)\W{0,2})?\d")  # "my FAR is 2": said, not asked

NEEDS = {"use": "use", "plot": "plot_size", "road": "road_width", "height": "height", "floors": "floors", "old_new": "new_or_old", "zone": "zone"}  # in the order in which it is asked


@dataclass(frozen=True)
class Wish:
    types: tuple[str, ...] = ()
    extra: bool = False  # with bought floor area
    sisters: frozenset[str] = frozenset()  # uses that the question only means by a near kind: "guest house"


def _asked_for(words: re.Pattern[str], text: str) -> bool:
    return any(not GIVEN.match(text[one.end():]) for one in words.finditer(text))


def wish(question: str, also: Sequence[str], case: Case) -> Wish:
    """also: the same question in other words. They only help to name the thing; what speaks against it counts wherever it stands."""
    text = "\n".join([question, *also])
    if not ASKS.search(text) or OTHER_THING.search(text):
        return Wish()
    types: list[str] = []
    if GAP.search(text) or LEAVE_FREE.search(question) and any(words.search(question) for words in HINGLISH.values()):
        named = sides_named(GAP.sub(" ", text)) | {side for side, words in HINGLISH.items() if words.search(question)}
        types += [side for side in GAPS if side in named or not named]
    types += [FAR] if _asked_for(FAR_WORDS, text) else []
    types += [COVER] if _asked_for(COVER_WORDS, text) else []
    types += [HEIGHT] if "height" not in case.measures and HOW_HIGH.search(text) else []
    types += [PARKING, PARKING_SHARE] if HOW_MANY_CARS.search(text) else []
    return Wish(tuple(types), bool(EXTRA.search(text)), sisters_in(question))


def _holds(range_: Mapping[str, Any], value: float) -> bool:
    v, low, high = Decimal(f"{value:g}"), range_.get("low"), range_.get("high")
    low, high = (None if end is None else Decimal(str(end)) for end in (low, high))
    return (low is None or v > low or v == low and bool(range_["with_low"])) and (high is None or v < high or v == high and bool(range_["with_high"]))


def against(entry: ReadyFigure, case: Case, wanted: Wish) -> tuple[bool, tuple[str, ...]]:
    """Is it for another case? If not: which of its conditions the person said nothing about."""
    values, open_ = _values(case), []
    for name, told in entry.conditions.items():
        choice = told.get("choice", "")
        if name in ("plot", "road", "height", "floors", "width", "depth"):
            if name not in values:
                open_.append(name)
            elif not _holds(told, values[name]):
                return True, ()
        elif name == "use":
            rule, out = (frozenset(), frozenset({choice[4:]})) if choice.startswith("not ") else (frozenset({choice}), frozenset())
            how = suits(case.uses, rule, out)
            if how == "no":
                return True, ()
            open_ += ["use"] if how == "narrower" else []
            open_ += ["near kind"] if choice.removeprefix("not ") in wanted.sisters else []  # a figure for hotels is none for guest houses; the search answers
        elif name == "zone":
            if case.zones and case.zones != {choice}:
                return True, ()
            open_ += [] if case.zones else ["zone"]
        elif name == "old_new":
            if case.old is not None and case.old != (choice == "old"):
                return True, ()
            open_ += ["old_new"] if case.old is None else []
        elif name == "kind" and choice in ("basic", "with extra"):
            if wanted.extra != (choice == "with extra"):
                return True, ()
        elif name != "kind":
            open_.append(name)
    return False, tuple(open_)


def _narrowest(entries: Sequence[ReadyFigure]) -> list[ReadyFigure]:
    """For a house the rule for houses counts, not the one for all homes, and that one before a rule for every building."""
    def of(entry: ReadyFigure) -> str:
        return entry.conditions.get("use", {}).get("choice", "")

    def beaten(entry: ReadyFigure) -> bool:
        mine = of(entry)
        return any((other := of(one)) != mine and other and (not mine or mine.startswith("not ") and not other.startswith("not ") or not other.startswith("not ") and mine in wider(other)) for one in entries)

    return [one for one in entries if not beaten(one)]


def for_this_case(entries: Sequence[ReadyFigure], case: Case, wanted: Wish) -> tuple[list[ReadyFigure], str]:
    """The entries of one type that are for exactly this case, or what the person has to say first. Neither: there is no ready figure for it."""
    rest = [(entry, open_) for entry in entries for no, open_ in [against(entry, case, wanted)] if not no]
    missing = {name for _, open_ in rest for name in open_}
    if missing - set(NEEDS):  # a width of the plot, or a condition that is new here: it can not be asked for, so the usual search answers alone
        return [], ""
    if missing:
        return [], next(name for name in NEEDS if name in missing)
    kinds: dict[tuple[str, str, Any], list[ReadyFigure]] = {}
    for entry in _narrowest([entry for entry, _ in rest]):
        kinds.setdefault((entry.conditions.get("kind", {}).get("choice", ""), entry.per_what, entry.per), []).append(entry)
    if any(len({one.value for one in same}) > 1 for same in kinds.values()):
        return [], ""  # two figures for one case: nobody but a person can settle that
    if len({(kind, what) for kind, what, _ in kinds}) < len(kinds):
        return [], ""
    return [same[0] for same in kinds.values()], ""

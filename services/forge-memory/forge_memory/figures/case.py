"""For whom does a figure count? The case is put together from every place that speaks of it: the cells of the row, the heading of the column, the row that names a group,
the title, the sentence above and the headings of the page. What a program can not hold against a question later is no case for a ready figure, and is said."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace

from ..answer.fits import ANY_BUILDING, FOR_NEW, FOR_OLD, HIGH, LOW, ranges_in
from ..answer.uses import without_wider, zones_in
from ..search.schemes import scheme_named
from .named import left_over, sisters_in, uses_of
from .steps import STOREYS, Step, in_base, plain, shared, step_of

RANGES = ("plot", "road", "height", "floors", "width", "depth")
FIRST, MOST_USES = 3, 6  # headings of the page that are read; uses that one row may name
CLASS_OF_TOWN = re.compile(r"\b(?:municipal(?:ity|ities)?|corporations?|nagar\s+pan\w+|(?:first|second|third|selection|special)\s+grade|class\s+[ivx]+\s+towns?|towns?|cit(?:y|ies)|metropolitan|villages?|panchayats?|"
                           r"nagar\s+(?:nigam|palika)|town\s+panchayat)\b|नगर\s*(?:निगम|पालिका|पंचायत)|श्रेणी", re.I)
SPECIAL = re.compile(r"\bcorner\b|\bhill\w*|\bslop\w*|\bsprinkler\w*|\bstilt\b|\bpodium\b|\bbasement\b|\bcoastal\b|\bseismic\b|\bamalgamat\w*|\bsub-?divi\w*|\blay-?outs?\b|\bredevelop\w*|\bre-?construct\w*|"
                     r"\bcongested\b|\bcore\s+area\b|\bbuilt[- ]?up\s+area\b|\bold\s+(?:city|town)\b|\bspecial\s+area\b|कोने\s+(?:का|के)|पर्वतीय|पहाड़ी|बेसमेंट|स्टिल्ट|निर्मित\s+क्षेत्र", re.I)
EVERYBODY = re.compile(r"^\W*(?:all|any)\s+(?:buildings?|uses?|plots?|occupanc\w+)\W*$|^\W*(?:सभी|समस्त)\s+(?:भवन|भवनों|उपयोग|भूखण्ड)\W*$", re.I)
PLACES = re.compile(r"\b(?:rules?|bye-?\s?laws?|regulations?|act|code|chapter|annexures?|appendix|schedule|table|नियम|उपविधि|अध्याय|परिशिष्ट|तालिका)\b", re.I)


@dataclass(frozen=True)
class Known:
    """What is known of a case so far, and what speaks against using it."""

    steps: Mapping[str, Step] = field(default_factory=dict)
    uses: frozenset[str] = frozenset()  # several uses side by side: the figure counts for each
    out: frozenset[str] = frozenset()  # "other than residential"
    zone: str = ""
    old_new: str = ""
    everybody: bool = False  # the page says "all buildings"
    why: tuple[str, ...] = ()

    def but(self, *why: str) -> Known:
        return replace(self, why=tuple(dict.fromkeys([*self.why, *filter(None, why)])))

    def with_step(self, what: str, step: Step) -> Known:
        if what not in self.steps:
            return replace(self, steps={**self.steps, what: step})
        both = shared(self.steps[what], step)
        return replace(self, steps={**self.steps, what: both}) if both else self.but(f"two places name two different cases ({what})")


def told_for_whom(known: Known) -> Known:
    """A figure of which nothing says for which buildings it counts is no rule for everybody: the words may stand a page further up."""
    return known if known.uses or known.out or known.zone or known.everybody else known.but("it is not said for which use it counts")


def of_cell(known: Known, kind: str, text: str, heading: str, step: Step | None = None) -> Known:
    """What one cell or column heading of this kind adds. step: the step of a range, already read together with those above and under it."""
    if kind in RANGES:
        if step is None:
            return known.but(f"its case is not understood: {kind}")
        if kind == "floors" and not STOREYS.search(f"{text} {heading}"):
            return known.but("its case is not understood: floors")
        known = known.but("its case names something else besides") if step.left and not uses_of(text)[0] else known
        known = of_cell(known, "use", text, "") if step.left and uses_of(text)[0] else known
        return known.with_step(kind, step)
    if kind == "use":
        rule, out = uses_of(text)
        zones = zones_in(text)
        if SPECIAL.search(text) or CLASS_OF_TOWN.search(text):
            known = known.but("a case that no program can hold against a question")
        elif left_over(text):
            known = known.but("its case names something else besides")
        known = _ranges(known, text)
        known = known.but("its case has an exception") if rule and out or len(out) > 1 else known
        if not rule and not out:
            if zones:
                return of_cell(known, "zone", text, heading)
            return replace(known, everybody=True) if EVERYBODY.search(text) else known.but("its case is not understood: use")
        if rule and (known.uses or known.out):  # the nearer word is the narrower one: "Shops" under "B. Commercial"
            return replace(known, uses=without_wider(rule), out=frozenset())
        return replace(known, uses=without_wider(rule), out=out if not rule else frozenset())
    if kind == "zone":
        zones = zones_in(text) or zones_in(f"{text} zone")
        return replace(known, zone=next(iter(zones))) if len(zones) == 1 else known.but("its case is not understood: zone")
    if kind == "old_new":
        old, new = bool(FOR_OLD.search(text) or re.match(r"\W*existing", text, re.I)), bool(FOR_NEW.search(text) or re.match(r"\W*new\b", text, re.I))
        return replace(known, old_new="old" if old else "new") if old != new else known.but("its case is not understood: old or new")
    return known.but("a case that no program can hold against a question")


def _ranges(known: Known, text: str) -> Known:
    """ "For plots above 500 sq m" in running words."""
    for one in ranges_in(text):
        step = step_of(one.words)
        based, why = in_base(step, one.what, "") if step and one.what in RANGES else (None, "a measure in its title is not understood")
        known = known.with_step(one.what, based) if based else known.but(why)
    return known


def of_words(known: Known, text: str, *, near: bool, title: bool = False) -> Known:
    """What a title or a sentence adds. near: it stands right at the table, so every condition in it counts. From further away only what is still open is taken.
    title: every word of it has to be understood."""
    text = plain(text)
    if not text:
        return known
    if title and (words := left_over(text, title=True)):
        known = known.but("its title names something else besides", *(["a case that no program can hold against a question"] if SPECIAL.search(" ".join(words)) else []))
    if near:
        known = known.but("it names a near kind of use only") if sisters_in(text) else known
        known = _ranges(known, text)
        known = replace(known, everybody=True) if ANY_BUILDING.search(text) else known
        named = scheme_named(text, "")
        known = known.but(f"made for a special case: {named}") if named else known
        if (HIGH.search(text) or LOW.search(text)) and "height" not in known.steps:
            known = known.but("made for a special case: high-rise or low-rise buildings, without a height")
        if FOR_OLD.search(text) and not FOR_NEW.search(text) and not known.old_new:
            known = replace(known, old_new="old")
    if not known.uses and not known.out:
        rule, out = uses_of(text)
        if rule or out:
            known = replace(known, uses=without_wider(rule), out=out if not rule else frozenset()).but("its case has an exception" if rule and out or len(out) > 1 else "")
    zones = zones_in(text)
    if not known.zone and len(zones) == 1 and near:
        known = replace(known, zone=next(iter(zones)))
    return known


def of_surroundings(known: Known, title: str, only_for: str, above: str, headings: str, paper: str) -> Known:
    """Everything over the table, the nearest first. above: the sentence above the table and the words between title and table."""
    if only_for.strip():
        before = known
        known = of_words(known, only_for, near=True, title=True)
        # "Only for: ..." must be understood fully: a condition nobody took in would make a rule for a few one for all
        if known == before and not uses_of(only_for)[0] & known.uses:
            known = known.but("made for a special case: " + " ".join(only_for.split())[:60])
    known = of_words(known, title, near=True, title=True)
    known = of_words(known, above.strip().split("\n")[-1][-400:], near=True)
    parts = [one for one in re.split(r"[\n>]", headings) if one.strip()][-FIRST:]
    for n, one in enumerate(reversed(parts)):
        known = of_words(known, one, near=n == 0)
        named = scheme_named(one, "")
        known = known.but(f"made for a special case: {named}") if named else known
    named = scheme_named(paper, "")
    return known.but(f"made for a special case: {named}") if named else known


def choices_of(known: Known) -> Sequence[dict[str, str]]:
    """The chosen conditions, once for each use that is named side by side."""
    base = {**({"zone": known.zone} if known.zone else {}), **({"old_new": known.old_new} if known.old_new else {})}
    if known.out:  # several of them were told above as an exception that no choice can hold
        return [{**base, "use": f"not {min(known.out)}"}]
    return [{**base, "use": use} for use in sorted(known.uses)] or [base]

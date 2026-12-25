"""The wanted figures: what a model may call them, the words that must stand on the page for each, and the unit and direction a rule of this kind has."""

from __future__ import annotations

import re
from dataclasses import dataclass

FRONT, SIDE, REAR = "rules.front_gap", "rules.side_gap", "rules.rear_gap"
FAR, HEIGHT, COVER = "rules.far", "rules.height", "rules.ground_cover"
PARKING, PARKING_SHARE = "rules.parking", "rules.parking_share"
LEAST, MOST = "at least", "at most"


@dataclass(frozen=True)
class Subject:
    unit: str
    direction: str
    odd_below: float  # in the unit of the type: nobody writes such a rule, so the page or its reading is wrong
    odd_above: float


SUBJECTS = {
    FRONT: Subject("m", LEAST, 0.3, 40), SIDE: Subject("m", LEAST, 0.3, 40), REAR: Subject("m", LEAST, 0.3, 40),
    FAR: Subject("ratio", MOST, 0.1, 20), HEIGHT: Subject("m", MOST, 2.4, 350), COVER: Subject("percent", MOST, 5, 100),
    PARKING: Subject("ecs", LEAST, 0.1, 20), PARKING_SHARE: Subject("percent", LEAST, 2, 100),
}
GAPS = (FRONT, SIDE, REAR)

# What a model may call a row or a column that holds figures: the types it makes, and the "kind" that tells two of one type apart.
MEANS: dict[str, tuple[tuple[str, ...], str]] = {
    "front gap": ((FRONT,), ""), "side gap": ((SIDE,), ""), "first side gap": ((SIDE,), "first side"), "second side gap": ((SIDE,), "second side"), "rear gap": ((REAR,), ""),
    "side and rear gap": ((SIDE, REAR), ""), "gap on all sides": (GAPS, ""), "floor area ratio": ((FAR,), "basic"), "floor area ratio with bought or extra area": ((FAR,), "with extra"),
    "greatest height": ((HEIGHT,), ""), "ground cover": ((COVER,), ""), "number of parking places": ((PARKING,), ""), "share of area for parking": ((PARKING_SHARE,), ""),
}

_GAP = r"set\s?-?\s?backs?|open\s+spaces?|margins?|building\s+line|marginal|सेट\s?-?\s?बैक|सैट\s?बैक|खुला\s+(?:स्थान|क्षेत्र)|खुली\s+जगह"
GAP = re.compile(_GAP, re.I)
_WORDS = {
    "front": re.compile(r"\bfront(?!age)|\broad\s?-?\s?side\b|building\s+line|अग्र|सामने|आगे|फ्रंट|फ़्रंट", re.I),
    "rear": re.compile(r"\brear\b|\bback\b(?!\s*[- ]?up)|पश्च|पृष्ठ|पीछे|रियर", re.I),
    "side": re.compile(r"\bsides?\b|\bside(?=[(\d])|पार्श्व|साइड|बगल", re.I),
    "all": re.compile(r"\ball[\s-]*(?:a)?round\b|\ball\s+(?:the\s+)?(?:four\s+)?sides\b|\bsurrounding\b|चारों?\s+(?:ओर|तरफ)|सभी\s+(?:ओर|तरफ)", re.I),
    "rest": re.compile(r"\b(?:remaining|other|rest)\b[^.|]{0,14}\bsides?\b|\bsides?\s*(?:and|&|/)\s*rear\b|\brear\s*(?:and|&|/)\s*sides?\b|शेष\s+(?:तरफ|ओर|पार्श्व)|अन्य\s+(?:तरफ|ओर)", re.I),
}
FAR_WORDS = re.compile(r"\bf\s?\.?\s?a\s?\.?\s?r\b|\bf\s?\.?\s?s\s?\.?\s?i\b|\bfloor\s+(?:area|space)\s+(?:ratio|index)|एफ\s?\.?\s?ए\s?\.?\s?आर|तल\s+क्षेत्र(?:फल)?\s+अनुपात|फर्शी?\s+क्षेत्र(?:फल)?\s+अनुपात", re.I)
COVER_WORDS = re.compile(r"\bground\s+cover\w*|\bplot\s+cover\w*|\b(?:maximum|max\.?|permissible|site)\s+cover\w*|\bcoverage\b|कवरेज|आच्छादन|भू-?\s?आच्छाद", re.I)
HEIGHT_WORDS = re.compile(r"\bheight\b|\bht\b\.?|ऊँचाई|ऊंचाई|उँचाई|उंचाई", re.I)
PARKING_WORDS = re.compile(r"\bparking\b|\be\.?\s?c\.?\s?s\b|\bcar\s+spaces?\b|पार्किंग|ई\s?\.?\s?सी\s?\.?\s?एस|वाहन\s+स्थान", re.I)
ANY = re.compile("|".join([_GAP, FAR_WORDS.pattern, COVER_WORDS.pattern, HEIGHT_WORDS.pattern, PARKING_WORDS.pattern, _WORDS["front"].pattern, _WORDS["rear"].pattern, r"\bsides?\b"]), re.I)

# Words that make a figure something else than the rule for a new building: what is there already, what is paid for, how much one may err.
NOT_THE_RULE = re.compile(
    r"\bexisting\b|\bproposed\b|\bprovided\b(?!\s+that)|\binfring\w*|\bdeviat\w*|\bcompound\w*|\bregulari[sz]\w*|\bcharg(?:e|ed|es|eable)\b|\bfees?\b|\bpenalt\w*|\brates?\b|\brs\b\.?|₹|\bdifference\b"
    r"|\bnotification\s+d(?:a?te?d?)\b|\bdated\b|\bas\s+on\b|\bself[- ]certif\w*|\brelax\w*|\btoleran\w*|\bstack\w*|\bshafts?\b|\bventilation\b|\bplinth\b|\briser\b|\bparapet\b|\bboundary\b|\bcompound wall\b|\bcompletion\b|\boccupation certificate\b"
    r"|विद्यमान|प्रस्तावित|शुल्क|शमन|विचलन|दर\b|अधिसूचना", re.I)
EXTRA = re.compile(r"\badditional\b|\bpurchas\w*|\bpremium\b|\btdr\b|\bincentive\b|\bbeyond\b|\bbonus\b|\bpaid\b|\bcompensatory\b|\bfungible\b|\bmaximum\s+(?:with|including)\b|\bcharged\b|क्रय|अतिरिक्त|प्रीमियम", re.I)
BASIC = re.compile(r"\bbase\b|\bbasic\b|\bfree\b|\bnormal\b|\bpermissible\b|\bpermitted\b|\bmax(?:imum|\.)?|आधार|मूल|अधिकतम|अनुमन्य|अनुमेय", re.I)
SPACE_PER_CAR = re.compile(r"\b(?:area|space|sq\.?\s*m\w*\.?|square\s+met\w+)\b[^|]{0,40}\b(?:per|for\s+(?:each|every|one))\s+(?:e\.?c\.?s|car|vehicle|equivalent)|\bper\s+(?:ecs|car\s+space)\b|प्रति\s+(?:ईसीएस|कार|वाहन)", re.I)
MIN = re.compile(r"\bmin(?:imum|\.)?(?![a-z])|\bnot\s+(?:be\s+)?less\s+than|\bat\s?least|न्यूनतम|कम\s+से\s+कम|से\s+कम\s+(?:नहीं|न)", re.I)
MAX = re.compile(r"\bmax(?:imum|\.)?(?![a-z])|\bnot\s+(?:to\s+)?(?:be\s+)?(?:exceed\w*|more\s+than|above)|\bup\s?to\b|अधिकतम|से\s+अधिक\s+(?:नहीं|न)", re.I)
MOST_SAID = re.compile(MAX.pattern + r"|\bpermissible\b|\bpermitted\b|\ballowed\b|\ballowable\b|अनुमन्य|अनुमेय", re.I)

# Things that stand in a gap, or have a height or an area of their own: the ready figures are for the building itself.
OTHER_THING = re.compile(
    r"\b(?:in|within|into|inside|over)\s+(?:the\s+|my\s+)?(?:\w+\s+)?(?:set\s?-?backs?|open\s+space|margins?|gap)\b|\b(?:projection|balcon\w*|chh?ajj?a|canop\w*|porch|stair\w*|ramp\w*|lifts?|basement\w*|compound|boundary|"
    r"fence|gate|guard\s+room|room|kitchen|toilet|bath\w*|parapet|plinth|ceiling|storey\s+height|floor\s+height|door|window|corridor|passage|shaft|courtyard|mezzanine|loft|garage|swimming|tank|tree|hoarding|sign\w*|antenna|"
    r"aisle|driveway|parking\s+(?:bay|slot|space)\s+size|size\s+of\s+(?:a\s+)?(?:car|parking)|fees?|charges?|penalt\w*|fine|compound(?:ing|able)|deviation|relax\w*|toleran\w*)\b"
    r"|छज्जा|बालकनी|सीढ़ी|सीढ़ी|रैंप|लिफ्ट|तहखान|बेसमेंट|चारदीवारी|कमर[ाे]|शुल्क|जुर्माना|शमन|सेटबैक\s+में", re.I)


def sides_named(text: str) -> frozenset[str]:
    """Which gaps a heading speaks of. "Front, rear and sides" are three, "all round" is all of them."""
    if _WORDS["all"].search(text):
        return frozenset(GAPS)
    found = {FRONT} if _WORDS["front"].search(text) else set()
    if _WORDS["rest"].search(text):
        return frozenset(found | {SIDE, REAR})
    found |= {REAR} if _WORDS["rear"].search(GAP.sub(" ", text)) else set()  # "set back" is no word for the rear
    return frozenset(found | ({SIDE} if _WORDS["side"].search(text) else set()))


def backed(means: str, near: str, around: str) -> str:
    """Do the words of the page say the same as the model? near: the heading of the column or the name of the row. around: the headings above it and the title of the table.
    "" when they do; else the reason. The page is the second reader here: a wrong label is as dangerous as a wrong figure."""
    types, kind = MEANS[means]
    both = f"{near}\n{around}"
    if NOT_THE_RULE.search(near):
        return "its heading speaks of another thing than the rule itself"
    if types[0] in GAPS:
        named = sides_named(near) or sides_named(around)
        if not GAP.search(both) and not (named and re.search(r"न्यूनतम|minimum|\bmin\b", both, re.I)):
            return "no word for a gap stands with it"
        if means == "side and rear gap" and named == {SIDE, REAR} or named == set(types):
            return ""
        return "its heading names another side" if named else "its heading names no side"
    if types[0] == FAR:
        if not FAR_WORDS.search(both):
            return "no word for floor area ratio stands with it"
        if re.search(r"\bin\s+sq\w*\W*m|\bsqm\b|वर्ग\s*मी", near, re.I):
            return "a floor area, not a ratio"
        return "bought or extra floor area is spoken of" if kind == "basic" and EXTRA.search(near) else "nothing there speaks of extra floor area" if kind == "with extra" and not EXTRA.search(both) else ""
    words = {HEIGHT: HEIGHT_WORDS, COVER: COVER_WORDS, PARKING: PARKING_WORDS, PARKING_SHARE: PARKING_WORDS}[types[0]]
    others = [one for one in (HEIGHT_WORDS, COVER_WORDS, FAR_WORDS) if one is not words and one.search(near)]
    if not words.search(near) and others or not words.search(both):
        return "no word for this figure stands with it"
    if types[0] in (PARKING, PARKING_SHARE) and SPACE_PER_CAR.search(near):
        return "the space that one car takes, not the number of places"
    if types[0] == HEIGHT and not MOST_SAID.search(both):  # "Height of the building: up to 10 m | 10 to 24 m" only sorts buildings
        return "it is not said that this is the greatest height"
    if types[0] in (HEIGHT, COVER) and EXTRA.search(near):
        return "an extra on top of the rule"
    return ""


def against_direction(type_id: str, text: str) -> bool:
    """A "minimum height" is no greatest height. Where both words stand ("minimum front, maximum cover") nothing is held against it."""
    low, high = bool(MIN.search(text)), bool(MAX.search(text))
    return low != high and high == (SUBJECTS[type_id].direction == LEAST)

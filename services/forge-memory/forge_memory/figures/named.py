"""Which use a cell or a title names, and what it names besides. "Fire training college" is a college, but its figure is not the one for colleges: a word that nobody
took in keeps an entry from being ready."""

from __future__ import annotations

import re
from html import unescape

from ..answer.uses import _WORDS, NOT_THESE, ZONE, for_uses
from .steps import FIGURE, UNITS, plain
from .subjects import COVER_WORDS, FAR_WORDS, GAP, HEIGHT_WORDS, PARKING_WORDS

NO_HOME = re.compile(r"\b(?:guest|boarding|lodging|eating|rest|farm|row|power|slaughter|gas|public|club|ware|dharam|night|play|pump|cattle|poultry)[\s-]*houses?\b", re.I)
# answer/uses.py puts near kinds under one name, which is right for a search. A figure for hotels is none for guest houses: here a use only counts when it is called by its own name.
SISTERS = {
    "hotel": r"motels?|lodg(?:e|es|ing)(?:\s*houses?)?|guest[- ]?houses?|resorts?|home[- ]?stays?|गेस्ट हाउस|लॉज", "hostel": r"dharm?a?m?sh?alas?|old[- ]age homes?|orphanages?|धर्मशाला",
    "college": r"coaching(?: centres?| centers?| institutes?)?|polytechnics?|कोचिंग", "school": r"play[- ]?schools?|nursery[- ]schools?|kindergartens?|creches?", "clinic": r"dispensar(?:y|ies)|diagnostic (?:centres?|centers?)|patholog(?:y|ical)|औषधालय",
    "hospital": r"nursing homes?|maternity homes?|sanatori(?:a|um)|नर्सिंग होम", "office": r"banks?", "restaurant": r"canteens?|food courts?", "cinema": r"theat(?:re|er)s?|multiplex(?:es)?|मल्टीप्लेक्स",
    "factory": r"workshops?", "storage": r"cold stor(?:e|es|ages?)|logistics?(?: parks?)?", "assembly": r"stadi(?:um|a|ums)|exhibition halls?", "it building": r"data cent(?:re|er)s?",
}
_SISTER = {use: re.compile(rf"(?<![\w-])(?:{words})(?![\w])", re.I) for use, words in SISTERS.items()}
ONE_HOME = re.compile(r"\bplotted\b|\bindividual\b|\bindependent\b|\bdetached\b|पृथक|भूख[ण]?[्ं]?डीय|एकल", re.I)
SAME = re.compile(r"\b(?:boarding|lodging|guest)(?:\s+(?:and|&|/)\s*(?:boarding|lodging))?(?:\s*houses?)?\b|\bdharm?a?m?shala?s?\b|\bbungalows?\b|\bvillas?\b|\bdwellings?\s+units?\b", re.I)
_PLAIN = re.compile(
    r"\b(?:a|an|the|of|for|in|on|to|by|at|as|and|or|with|from|per|any|all|other|others|than|etc|type|types|kind|kinds|category|categories|class|use|uses|used|occupancy|occupancies|premises?|buildings?|plots?|plotted|"
    r"sites?|land|area|areas|individual|independent|detached|development|purposes?|activity|activities|nature|size|sizes|new|construction|houses?|units?|zones?|no|sr|sl|serial|name|description|item)\b"
    r"|(?<![\u0900-\u097f])(?:और|एवं|एवम्|या|अथवा|व|के|का|की|में|हेतु|लिए|लिये|पर|से|अन्य|सभी|प्रकार|उपयोग|उपयोगों|भवन|भवनों|भूखण्ड|भूखंड|भूखण्डों|भूखंडों|भूखण्डीय|प्लॉट|प्लॉटों|परिसर|विकास|निर्माण|पृथक|अलावा|अतिरिक्त|छोड़कर|नये|नए)(?![\u0900-\u097f])", re.I)
_TITLE = re.compile(
    r"\b(?:tables?|annexures?|appendix|schedule|chapter|part|form|minimum|maximum|min|max|permissible|permitted|allowed|allowable|required|requirements?|prescribed|provisions?|regulations?|rules?|bye-?laws?|norms?|standards?|"
    r"controls?|parameters?|limits?|details?|statement|front|rear|side|sides|setbacks?|open|spaces?|space|margins?|marginal|around|exterior|interior|gaps?|floor|ratio|index|ground|coverage|cover|height|parking|car|equivalent|"
    r"different|various|respective|following|given|below|under|shown|specified|according|based|corresponding|general|be|is|are|shall|left|kept|provided|maintained|which|may|case|cases|wise|width|widths|depth|road|roads|street|streets|"
    r"abutting|facing|planning|architectural|building|permissibility|applicable|vis|percentage|percent|sq|sqm|metres?|meters?|mts?|mtrs?|contd|schemes?|continued|this|these|that|will|time|not|exceeding|above|upto|up|more|less|between|high|low|rise)\b"
    r"|(?<![\u0900-\u097f])(?:तालिका|सारणी|अनुसूची|परिशिष्ट|न्यूनतम|अधिकतम|सेटबैक|सेट|बैक|अनुमन्य|अनुमेय|मानक|मानकों|विवरण|नियम|उपविधि|भू|आच्छादन|ऊँचाई|ऊंचाई|पार्किंग|खुला|खुले|स्थान|क्षेत्र|क्षेत्रफल|सड़क|मार्ग|चौड़ाई|निम्न|निम्नलिखित|अनुसार|"
    r"दिये|दिए|गये|गए|है|हैं|होगा|होगी|होंगे|निम्नवत्|विभिन्न|आकार|तथा|वर्ग|मीटर|मी|नियंत्रण|लागू|नीचे|ऊपर|दर्शाये|दर्शाए|अध्याय|ब्यौरा|दिया|गया|दी|गई)(?![\u0900-\u097f])", re.I)


def uses_of(text: str) -> tuple[frozenset[str], frozenset[str]]:
    """As for_uses, with the slips that matter for a figure put right: a boarding house is no home, and a plotted home is one house and no block of flats."""
    rule, out = for_uses(text)
    if "house" in rule and NO_HOME.search(text) and "house" not in for_uses(NO_HOME.sub(" ", text))[0]:
        rule -= {"house"}
    if "residential" in rule and ONE_HOME.search(text):
        rule = rule - {"residential"} | {"house"}
    return rule - sisters_in(text), out


def sisters_in(text: str) -> frozenset[str]:
    """The uses that are only meant by the name of a near kind: "guest house" for hotel, "coaching centre" for college."""
    rule, _ = for_uses(text)
    return frozenset(use for use in rule if use in _SISTER and _SISTER[use].search(text) and use not in for_uses(_SISTER[use].sub(" ", text))[0])


def left_over(text: str, *, title: bool = False) -> list[str]:
    """The words of a cell, or of a title, that name something no condition of an entry holds."""
    rest = plain(unescape(text))
    sisters = [word for use in sorted(sisters_in(rest)) for word in _SISTER[use].findall(rest)]
    rest = NOT_THESE.sub(" ", rest)
    for words in (ZONE, SAME, *reversed(_WORDS.values()), *((GAP, FAR_WORDS, COVER_WORDS, HEIGHT_WORDS, PARKING_WORDS) if title else ())):
        rest = words.sub(" ", rest)
    rest = UNITS.sub(" ", FIGURE.sub(" ", rest)) if FIGURE.search(rest) else rest
    rest = _PLAIN.sub(" ", _TITLE.sub(" ", rest) if title else rest)
    return [*sisters, *re.findall(r"[^\W\d_][\w\u0900-\u097f]{2,}", rest)]

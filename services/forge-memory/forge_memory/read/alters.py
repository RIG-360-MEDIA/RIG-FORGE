"""Does a paper that was sorted as a mere notice alter the text of its rule? "The word "Annexure 3.1" in clause 3.2.1 shall be read as "Appendix 3.1"" does, whatever the paper calls itself.
Left as a notice it would never stand beside the rule in an answer."""

from __future__ import annotations

import re
from collections.abc import Mapping

DOES = re.compile(
    r"\b(?:shall|is|are|stands?|hereby)\W+(?:be\W+|hereby\W+|also\W+|accordingly\W+){0,2}(?:substituted|inserted|omitted|deleted|replaced|(?:amended|revised|modified)\W+as\s+(?:under|follows))\b(?!\s+(?:for\s+and|with\s+flexible|in\s+the\s+licen))"
    r"|\b(?:shall|may|to)\W+be\W+read\W+as\b(?!\s+per)|\bis\s+replaced\s+by\b"
    r"|प्रतिस्थापित\W{0,3}(?:/\W?संशोधित\W+)?(?:किय|किए|कर)|विलोपित\W+किय|के\s?स्थान\s?पर[^।]{0,120}रख(?:ा|\s+दिया)?\s+जा|बढ़ा(?:या|\s+किया|\s+दिया)\s+जा|पढ़ा\s+जा|जोड़ते\s+हुए|जोड़ा\s+जा\W{0,4}सक|(?:निम्नानुसार|निम्नवत)\W+संशोधित\W+किय", re.I)
PART = re.compile(r"\b(?:clause|rule|regulation|section|bye-?\s?law|chapter|annexure|appendix|table|schedule|sub-?rule|para(?:graph)?|code|provision|page|s\.?\s?no|serial)\b|नियम|विनियम|उपविधि|धारा|प्रस्तर|अनुसूची|तालिका|अध्याय|कालम", re.I)
EMPTY = {"the", "and", "for", "act", "rules", "regulations", "code", "order", "policy", "notification", "model", "state", "revised", "unified", "building", "byelaws", "laws", "bye"}
QUOTES = re.compile(r"following (?:has|have|had|was|were) (?:been )?(?:provided|inserted|notified)", re.I)  # it only repeats an earlier change
FAR, NEAR, MOST_PAGES = 420, 1800, 45


def _tidy(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\s?\(unclear\)", "", text))


def _speaks_of(text: str, law: str) -> bool:
    """A gazette holds other papers too: the page must name the law. A Hindi page cannot be held against an English name."""
    words = {word for word in re.findall(r"[a-z]{3,}", law.lower())} - EMPTY
    low = text.lower()
    return not words or len(re.findall(r"[\u0900-\u097f]", text)) > 0.3 * len(text) or sum(word in low for word in words) >= 0.6 * len(words)


def alters(pages: Mapping[int, str], law: str) -> str:
    """The words with which the paper alters a part of the rule, else nothing."""
    if len(pages) > MOST_PAGES:
        return ""
    for number in sorted(pages):
        text = _tidy(pages[number])
        for hit in DOES.finditer(text):
            before = text[max(0, hit.start() - FAR):hit.start()]
            if PART.search(before) and not QUOTES.search(before) and _speaks_of(text[max(0, hit.start() - NEAR):hit.end() + NEAR], law):
                return text[max(0, hit.start() - 110):hit.end() + 50].strip()
    return ""

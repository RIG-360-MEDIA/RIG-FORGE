"""The words of a law's name, the same for a paper in Hindi and for our list in English, and whether a text names a law in one edition."""

from __future__ import annotations

import re
from collections.abc import Mapping, Set

from .letters import whole_words

FIGURES = str.maketrans("०१२३४५६७८९", "0123456789")
SMALL = frozenset(("the", "and", "for", "said", "principal"))
NAME_THERE = 0.7  # so many of the words of a law's name must stand in the text
NEAR = 170  # letters before the year in which the name must stand

# Hindi papers name a law that our list names in English. Only words with one clear meaning; the state's name decides the state.
IN_ENGLISH: Mapping[str, tuple[str, ...]] = {hindi: tuple(english.split()) for words, english in {
    "भवन": "building", "विनियम विनियमों विनियमावली": "regulations", "उपविधि उपविधियों उपविधियां": "bye laws byelaws", "नियम नियमों नियमावली": "rules niyam", "अधिनियम": "act adhiniyam", "विकास": "development vikas",
    "नीति": "policy", "टाउनशिप": "township", "मॉडल माडल": "model", "एकीकृत": "unified integrated", "इन्टीग्रेटेड इंटीग्रेटेड": "integrated", "निर्माण": "construction", "प्राधिकरण": "authority", "टेक": "tech",
    "नगर": "town nagar", "ग्राम": "country gram", "नियोजन": "planning", "निवेश": "planning nivesh", "महायोजना": "master plan", "योजना": "plan scheme", "भूमि": "land bhumi", "नगरपालिका": "municipal municipality municipalities",
    "निगम": "corporation", "शमन": "compounding", "अपराधों": "offences", "अग्निशमन": "fire", "पार्किंग": "parking", "आवास": "housing", "कॉलोनी": "colony", "अपार्टमेन्ट अपार्टमेंट": "apartment",
    "राजस्थान": "rajasthan", "बिहार": "bihar", "उत्तर": "uttar", "मध्य": "madhya", "प्रदेश": "pradesh", "छत्तीसगढ़ छत्तीसगढ": "chhattisgarh", "उत्तराखण्ड उत्तराखंड": "uttarakhand", "हरियाणा": "haryana",
    "झारखण्ड झारखंड": "jharkhand", "दिल्ली": "delhi", "हिमाचल": "himachal", "देहरादून": "dehradun"}.items() for hindi in words.split()}


def words_of(text: str) -> set[str]:
    words = set(whole_words(text, 3))
    return words | {english for word in words for english in IN_ENGLISH.get(word, ()) if len(english) > 2}


def named_without_a_year(text: str, family: str) -> bool:
    """The name of the law stands there, and the figures behind it can not be read: "Rules, 20 (unclear)i2", "नियम, 2072 (unclear)"."""
    wanted = words_of(family) - SMALL
    text = text.translate(FIGURES)
    return len(wanted) >= 2 and any(len(wanted & words_of(text[max(0, hit.start() - NEAR):hit.start()])) >= NAME_THERE * len(wanted)
                                    for hit in re.finditer(r"(?<!\d)[\dil]{2,4}\s?\(unclear\)|(?<!\d)20[3-9]\d(?!\d)|(?<!\d)[4i]9\d\d(?!\d)", text))


def names_law(text: str, family: str, edition: str, others: Set[str]) -> bool:
    """Does the text name this law with this year, and with no year of another edition? others: the years of its other editions. A doubtful figure proves nothing."""
    wanted = words_of(family) - SMALL
    if len(wanted) < 2 or not edition:
        return False
    text, years = text.translate(FIGURES), set()
    for hit in re.finditer(r"(?<!\d)(?:19|20)\d\d(?!\d)(?!\s?\(unclear\))", text):
        if hit[0] in others or hit[0] == edition:
            if len(wanted & words_of(text[max(0, hit.start() - NEAR):hit.start()])) >= NAME_THERE * len(wanted):
                years.add(hit[0])
    return years == {edition}

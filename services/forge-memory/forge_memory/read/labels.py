"""Numbers that papers give to their parts: "Table 9-A", "Annexure III", "rule 12(3)". One label is one kind and one number, however it is written."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass

NAMES = {
    "table": r"tables?|तालिका|सारणी|टेबल|कोष्टक|तक्ता",
    "schedule": r"schedules?|अनुसूची",
    "annexure": r"annexures?|annex|अनुलग्नक|संलग्नक",
    "appendix": r"appendix|appendices|परिशिष्ट",
    "form": r"forms?|प्ररूप|प्रपत्र",
    "clause": r"rules?|regulations?|clauses?|bye-?\s?laws?|para(?:graph)?s?|sections?|नियम|विनियम|उपविधि|खण्ड|खंड|धारा|कलम",
}
KIND_OF = {kind: re.compile(rf"(?:{words})$", re.I) for kind, words in NAMES.items()}
SISTERS = {"annexure": "appendix", "appendix": "annexure"}  # one paper says "Annexure 3" where its own heading says "Appendix 3"
DIGITS = str.maketrans({**{chr(start + n): str(n) for start in (0x966, 0x9E6, 0xAE6, 0xA66, 0xB66, 0xBE6, 0xC66, 0xCE6, 0xD66) for n in range(10)}, "॥": "II", "।": "I"})
ROMAN = re.compile(r"^(?:X{0,3})(?:IX|IV|V?I{0,3})$")
# After the word: "No.", dashes, quotes. The number: 7, 9-A, 12.3-8, III, IIIA, A, A-1, BRS-VI. A letter must be a capital one, or "a" the article is a number.
BEFORE_NUMBER = r"\s*(?i:no\.?|nos\.?|number|संख्या|क्रमांक|क्र\.?|सं\.?)?[\s.:–—\-'\"“”‘’(\[]*"
PLAIN = r"\d{1,3}(?:\s?\.\s?\d{1,3})*(?:\s?[-–/]\s?\d{1,3}(?!\d|\.\d))?(?:\s?[-–]?\s?[A-Z](?![A-Za-z]))?"
TAIL = r"\s?[-–]\s?(?:[IVX]{1,5}|\d{1,2}|[A-Z])(?![A-Za-z])"
LETTERS = rf"(?:(?:[IVX]{{1,6}}(?:[A-Z]|\d{{1,2}}|{TAIL})?|[A-Z](?:[A-Z]?\d{{1,2}}|{TAIL})?|[A-Z]{{2,3}}{TAIL})(?![A-Za-z])|[क-ह](?![ऀ-ॿ])|॥|।{{1,3}})"
SUB = r"(?:\s?\(\s?[0-9A-Za-z]{1,5}\s?\)){0,4}"
MORE = r"(?:\s*(?:,|&|/|\band\b|\bor\b|\bto\b|तथा|एवं|और|से)\s*(?:{n}))*"
ONE = {
    kind: re.compile(rf"(?<![\w-])(?P<word>(?i:{words}))(?![A-Za-z])(?P<gap>{BEFORE_NUMBER})(?P<numbers>(?:{n}){MORE.format(n=n)})", 0)
    for kind, words in NAMES.items() for n in [rf"{PLAIN}{SUB}" if kind == "clause" else rf"(?:{PLAIN}|{LETTERS})"]
}
UNCLEAR = re.compile(r"\s?\(unclear\)")  # the reader's own mark behind a figure
SPLIT = re.compile(r"\s*(?:,|&|(?<=\d)/(?=\s?[A-Z])|(?<=[A-Z])/(?=\s?[A-Z])|\band\b|\bor\b|\bto\b|तथा|एवं|और|से)\s*")

ORDINALS = ("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth")
HINDI_ORDINALS = ("प्रथम", "द्वितीय", "तृतीय", "चतुर्थ", "पंचम", "षष्ठम", "सप्तम", "अष्टम", "नवम", "दशम")
NTH = re.compile(rf"\b(?P<nth>{'|'.join(ORDINALS)})\s+(?P<word>schedule)\b|(?<![ऀ-ॿ])(?P<nth2>{'|'.join(HINDI_ORDINALS)})\s+(?P<word2>अनुसूची)", re.I)


@dataclass(frozen=True)
class Label:
    kind: str
    number: str

    def __str__(self) -> str:
        return f"{self.kind} {self.number}"


@dataclass(frozen=True)
class Mention:
    label: Label
    word: str
    start: int
    end: int
    said: str


def _roman(text: str) -> int:
    value = {"I": 1, "V": 5, "X": 10}
    numbers = [value[c] for c in text]
    return sum(-n if n < max(numbers[i:]) else n for i, n in enumerate(numbers))


def tidy(kind: str, number: str) -> str:
    """ "9 - A" and "9A" are one, so are "III" and "3", "12.3-8" and "12.3.8". A clause keeps its brackets as steps: 29(3)(i) is 29.3.i."""
    text = number.translate(DIGITS).strip()
    if kind == "clause":
        steps = re.findall(r"\d+(?:\s?[-–]?\s?[A-Za-z](?![A-Za-z]))?|[A-Za-z]+", text)
        return ".".join(re.sub(r"[\s\-–]", "", step).lower() for step in steps)
    text = re.sub(r"\s", "", text).upper().replace("–", "-").replace("/", "-")
    bits = [str(_roman(bit)) if bit and ROMAN.match(bit) else bit for bit in re.split(r"[-.]", text) if bit]
    if len(bits) == 1 and (tail := re.match(r"^([IVX]{2,5})([A-H])$", bits[0])) and ROMAN.match(tail[1]):
        return f"{_roman(tail[1])}{tail[2]}"
    out = ""
    for bit in bits:  # a point only between two figures: "A-1" is A1, "12-8" is 12.8
        out += ("." if out and out[-1].isdigit() and bit[0].isdigit() else "") + bit
    return re.sub(r"(?<![\d.])0+(?=\d)", "", out)


def mentions(text: str, kinds: tuple[str, ...] = tuple(NAMES)) -> Iterator[Mention]:
    """Every label in a text, with lists taken apart: "Tables 5, 6 and 7" are three."""
    text = UNCLEAR.sub(lambda mark: " " * len(mark[0]), text)
    for hit in NTH.finditer(text) if "schedule" in kinds and STARTS["schedule"].search(text) else ():
        number = ORDINALS.index(hit["nth"].lower()) + 1 if hit["nth"] else HINDI_ORDINALS.index(hit["nth2"]) + 1
        yield Mention(Label("schedule", str(number)), hit["word"] or hit["word2"], hit.start(), hit.end(), re.sub(r"\s+", " ", hit[0]).lower())
    for kind in kinds:
        for hit in ONE[kind].finditer(text) if STARTS[kind].search(text) else ():
            if kind != "clause" and hit["word"].isupper() is False and not hit["gap"] and hit["numbers"][:1].isalpha():
                continue  # "formA" inside a word
            if kind == "clause" and SENTENCE_ENDS.search(hit["gap"]):
                continue  # "of the principal regulations.- 1) In clause (a)"
            spot = hit.start("numbers")
            for bit in SPLIT.split(hit["numbers"]):
                at = text.find(bit, spot)
                spot = at + len(bit)
                number = tidy(kind, bit)
                if number:
                    yield Mention(Label(kind, number), hit["word"], hit.start(), spot, re.sub(r"\s+", " ", f"{hit['word']} {bit}").strip().lower()[:80])


SENTENCE_ENDS = re.compile(r"[.:]\s*[-–—]|\n\s*\n")
LINE = re.compile(r"[^\n]+")
STARTS = {kind: re.compile(rf"(?:{words})", re.I) for kind, words in NAMES.items()}
BEFORE_TITLE = re.compile(r"^[\s|*#\"'“‘(\[\\\-–•★]*(?:\d{1,3}(?:\.\d{1,2})*[\s.)]*[\s|*#\"'“‘(\[]+)?")  # "12.1.1 Table C", and a footnote sign: "186 [TABLE-IX-A"
GLUED = re.compile(r"^((?i:form|schedule|annexure|appendix|table))(?=['’‘\"]?(?:[IVX]+|[A-RT-Z]|\d{1,2})(?![A-Za-z]))")  # "FORMI", "ScheduleIV"
RUNS_ON = re.compile(r"^\s*(?:shall|gives?|shows?|is\b|are\b|of\b|hereto|under|will|may|and\b|or\b|for the following|के अनुसार|में)", re.I)


def titles_in(text: str, kinds: tuple[str, ...]) -> list[tuple[Label, int]]:
    """Labels that stand as a title: first in their line, and the line does not go on as a sentence."""
    out = []
    for line in LINE.finditer(text):
        words = GLUED.sub(r"\1 ", BEFORE_TITLE.sub("", line[0], count=1))
        if not words or len(words) > 400 and "|" not in words:
            continue
        words = re.sub(r"^the\s+(?=\w+\s+schedule\b)", "", words, flags=re.I)
        kind = next((kind for kind in kinds if STARTS[kind].match(words)), "schedule" if "schedule" in kinds and NTH.match(words) else None)
        first = next((m for m in mentions(words[:140], (kind,)) if m.start == 0), None) if kind else None
        if first and not RUNS_ON.match(words[first.end:]):
            out.append((first.label, line.start()))
    return out

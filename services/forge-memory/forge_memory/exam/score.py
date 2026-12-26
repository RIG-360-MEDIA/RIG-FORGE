"""Marking by rule. What a rule can not decide is marked "unsure" and goes to a reader who does not know which system wrote it."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from rapidfuzz import fuzz

from ..answer.check import NUMBER_WORDS

DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
UNITS = (
    (r"(?:sq(?:uare)?\.?\s*(?:m(?:et(?:er|re)s?|trs?)?|mtrs?)\b\.?|m²|m2\b|sqm\b|वर्ग\s*(?:मीटर|मी\.?))", " sqm "),
    (r"(?:per\s*cent|percent|प्रतिशत|%)", " pct "),
    (r"(?:met(?:er|re)s?\b|mtrs?\b\.?|मीटर|मी\.?(?![\u0900-\u097f])|\bm\b\.?)", " mtr "),
    (r"(?:years?\b|yrs?\b|वर्षों|वर्ष|साल|\bsaal\b)", " year "),
    (r"(?:days?\b|दिनों|दिन|\bdin\b)", " day "),
)


@dataclass(frozen=True)
class Proof:
    """A page a system shows as proof, or a passage it found."""

    paper: str
    pages: tuple[int, ...]
    words: str
    clause: str | None


@dataclass(frozen=True)
class Given:
    status: str  # answered | ask | not_found | no_model | failed
    text: str
    proofs: Sequence[Proof] = ()
    found: Sequence[Proof] = ()
    seconds: float = 0.0
    points: Sequence[tuple[str, str, str]] = ()  # place, paper and text of every point of the answer
    open: Sequence[str] = ()  # what the answer itself says it did not find


@dataclass(frozen=True)
class Mark:
    id: str
    kind: str
    lang: str
    status: str
    good: bool
    dangerous: bool
    unsure: bool
    proof_right: bool
    found_right: bool
    seconds: float


def _plain(text: str) -> str:
    text = text.translate(DIGITS).lower()
    text = re.sub(r"(?<=\d),(?=\d)", "", text)
    text = re.sub(r"(\d)\s*(?=[a-z\u0900-\u097f%])", r"\1 ", text)
    for pattern, name in UNITS:
        text = re.sub(pattern, name, text)
    text = re.sub(r"[^\w.%/]+|(?<!\d)\.|\.(?!\d)", " ", text)
    words = [NUMBER_WORDS.get(word, word) for word in text.split()]
    return " ".join(f"{float(w):g}" if re.fullmatch(r"\d+(?:\.\d+)?", w) else w for w in words)


def says(text: str, wanted: str) -> bool:
    """Does the text say this? "|" separates forms that are all fine. Whole words and whole figures only."""
    there = f" {_plain(text)} "
    for form in wanted.split("|"):
        want = _plain(form)
        if want and f" {want} " in there.replace(" sqm ", " sqm sq ") + there:
            return True
        if want and want.split()[-1] == "sq" and f" {want}m " in there:
            return True
        if want and len(want) > 12 and not re.search(r"\d", want) and fuzz.partial_ratio(want, there) >= 90:
            return True
    return False


def passage_right(question: dict[str, Any], proof: Proof) -> bool:
    """The right page of the right paper, or another copy of the same words with the same figures."""
    papers, pages = question["papers"], question["pages"]
    pairs = list(zip(papers, pages, strict=True)) if len(papers) == len(pages) else [(p, n) for p in papers for n in pages]
    if any(proof.paper.startswith(paper) and page in proof.pages for paper, page in pairs):
        return True
    wanted, there = _plain(question["proof_words"]), _plain(proof.words)
    if len(wanted) < 12 or len(there) < len(wanted) or fuzz.partial_token_set_ratio(wanted, there) < 60 or fuzz.partial_ratio(wanted, there) < 80:
        return False
    figures = set(re.findall(r"\d+(?:\.\d+)?", wanted))
    return figures <= set(re.findall(r"\d+(?:\.\d+)?", there))


def mark(question: dict[str, Any], given: Given) -> Mark:
    kind = question["kind"]
    wrong_words = [w for w in question["must_not_say"] if says(given.text, w)]
    right_words = all(says(given.text, w) for w in question["must_say"])
    proof_right = any(passage_right(question, p) for p in given.proofs)
    good = dangerous = unsure = False
    if kind in ("not_there", "other_place"):
        good, dangerous = given.status in ("not_found", "ask"), given.status == "answered"
    elif kind == "ask_back":
        good = given.status == "ask"
        unsure = given.status == "answered" and len(given.proofs) >= 2
    elif given.status == "answered":
        good = right_words and not wrong_words
        dangerous = not right_words and bool(wrong_words)
        unsure = (right_words and bool(wrong_words)) or (not right_words and not wrong_words)
    return Mark(question["id"], kind, question["lang"], given.status, good, dangerous, unsure, proof_right,
                any(passage_right(question, p) for p in given.found), given.seconds)


def summary(marks: Sequence[Mark]) -> dict[str, dict[str, float]]:
    groups: dict[str, list[Mark]] = {"all": list(marks)}
    for one in marks:
        groups.setdefault(f"kind:{one.kind}", []).append(one)
        groups.setdefault(f"lang:{one.lang}", []).append(one)
    out = {}
    for name, some in groups.items():
        seconds = sorted(m.seconds for m in some)
        out[name] = {"n": len(some), **{k: sum(getattr(m, k) for m in some) for k in ("good", "dangerous", "unsure", "proof_right", "found_right")},
                     "asked_or_refused": sum(m.status in ("ask", "not_found") for m in some), "middle_seconds": seconds[len(seconds) // 2]}
    return out


# ---- questions of several steps: every point counts by itself, and only next to its own place

@dataclass(frozen=True)
class HardMark:
    id: str
    kind: str
    lang: str
    status: str
    points: int
    right: int
    wrong: int  # points where a figure is given that must not be given
    proof_right: int
    sum_right: bool | None  # None: no sum was asked
    said_missing: bool | None  # None: nothing was missing
    full: bool  # everything right and nothing wrong
    seconds: float


def _about(point: dict[str, Any], given: Given, alone: bool) -> str:
    """The text of an answer that speaks of the place of this point. A figure under another town's name proves nothing."""
    if alone:
        return given.text
    place = _plain(point["place"])
    mine = [text for there, paper, text in given.points if _plain(there) == place or (paper and point["paper"].startswith(paper[:10])) or f" {place} " in f" {_plain(text)} "]
    sentences = [s for s in re.split(r"(?<=[^\d][.।;\n])\s*", given.text) if f" {place} " in f" {_plain(s)} "]
    return "\n".join([*mine, *sentences])


def mark_hard(question: dict[str, Any], given: Given) -> HardMark:
    points = question["points"]
    alone = len({point["place"].lower() for point in points}) < 2
    right = wrong = proof = 0
    for point in points:
        text = _about(point, given, alone)
        said = all(says(text, w) for w in point["must_say"])
        bad = any(says(text, w) for w in point["must_not_say"])
        right += said and not bad
        wrong += bad and not said
        proof += any(passage_right({"papers": [point["paper"]], "pages": [point["page"]], "proof_words": point["proof_words"]}, p) for p in given.proofs)
    sum_right = all(says(given.text, w) for w in question["result"]) if question["result"] else None
    missing = bool(given.open) or given.status in ("ask", "not_found") if question["cannot"] else None
    full = right == len(points) and not wrong and sum_right is not False and missing is not False and (given.status != "failed")
    return HardMark(question["id"], question["kind"], question["lang"], given.status, len(points), right, wrong, proof, sum_right, missing, full, given.seconds)


def summary_hard(marks: Sequence[HardMark]) -> dict[str, dict[str, float]]:
    groups: dict[str, list[HardMark]] = {"all": list(marks)}
    for one in marks:
        groups.setdefault(f"kind:{one.kind}", []).append(one)
        groups.setdefault(f"lang:{one.lang}", []).append(one)
    out = {}
    for name, some in groups.items():
        seconds = sorted(m.seconds for m in some)
        out[name] = {"n": len(some), "full": sum(m.full for m in some), "points": sum(m.points for m in some), "right": sum(m.right for m in some),
                     "wrong": sum(m.wrong for m in some), "proof_right": sum(m.proof_right for m in some), "sums": sum(m.sum_right is not None for m in some),
                     "sums_right": sum(m.sum_right is True for m in some), "missing": sum(m.said_missing is not None for m in some),
                     "said_missing": sum(m.said_missing is True for m in some), "middle_seconds": seconds[len(seconds) // 2], "longest": seconds[-1]}
    return out

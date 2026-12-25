"""What does a changing paper alter? "In rule 12(3), for the words ... shall be substituted", "Amendment of Annexure II", or a table with "existing" beside "proposed".
Every instruction gets the label of what it alters. The passages after it hold its new words and belong to it, until the next instruction."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from .anchors import Piece
from .labels import KIND_OF, Label, Mention, mentions

DOES = (
    ("replace", re.compile(r"substitut|replac|to be read|(?:shall|may|be) (?:be )?read|प्रतिस्थापित|के स्थान पर|प्रतिस्थापन|पढ़ा जा", re.I)),
    ("delete", re.compile(r"\bomit|\bomission|delet|विलोपित|हटाया|लोप", re.I)),
    ("insert", re.compile(r"\binsert|\badded\b|\baddition of|\bappend|अंतःस्थापित|अन्तःस्थापित|अंत:स्थापित|जोड़|जोडा|बढ़ा", re.I)),
    ("change", re.compile(r"\bamend|\bmodif|\brevis|re-?number|re-?letter|संशोधन|संशोधित", re.I)),
)
ANY = re.compile("|".join(sign.pattern for _, sign in DOES), re.I)
QUOTED = re.compile(r"[\"“”„‟]([^\"“”„‟]{3,}?)[\"“”„‟]|‘‘(.{3,}?)’’", re.S)
OPEN_QUOTE = re.compile(r"(?:namely|as follows|as under|with the following|the following)\s*[,:;.\-–—]*\s*[\"“„‘'].*$|[:\-–—]\s*[\"“„].*$", re.I | re.S)
UNIT = re.compile(r"(?<=[;.।])\s+(?=[A-Z(\[0-9ऀ-ॿ])|\n+")
UNDER_POWER = re.compile(r"(?:powers? (?:conferred|vested)|in exercise|read with|under|by virtue of|provided (?:in|under)|conferred by|specified in|as per|as defined in|धारा)\W+(?:[\w-]+\W+){0,6}$", re.I)
OF_AN_ACT = re.compile(r"^(?:\s*\([^)]{1,5}\))*[^.;\n]{0,45}?\b(?:Act|Ordinance|अधिनियम)\b", re.I)
SUB_BEFORE = re.compile(r"(?:sub-?\s?(?:rule|regulation|clause|section|para|bye-?\s?law)s?|clauses?|item|entry)\s*(?:no\.?\s*)?((?:\(\s?[0-9A-Za-z]{1,5}\s?\)\s?)+)\W*(?:of|in|to|under)\s+(?:the\s+)?(?:said\s+)?$", re.I)
OLD_AND_NEW = re.compile(r"(?:existing|present|prevailing|current|original|as it is|for)\b.*(?:propos|amend|modif|revis|substitut|new|read)|(?:वर्तमान|प्रचलित|मूल|विद्यमान).*(?:संशोधित|प्रस्तावित|संशोधन)", re.I | re.S)
ROW_NUMBER = re.compile(r"(?<![\d.])(\d{1,3}(?:\.\d{1,3}){1,4})(?![\d.]*\s?(?:m\b|mtr|met|sq|%|ha\b))")


@dataclass(frozen=True)
class Tie:
    piece: int
    label: Label
    action: str
    said: str


def _action(text: str) -> str:
    return next((name for name, sign in DOES if sign.search(text)), "")


def _without_quotes(text: str) -> str:
    """The new words themselves may name other rules. Letters keep their place."""
    def blank(hit: re.Match[str]) -> str:
        inside = hit[0]
        return inside if len(inside) < 60 and next(mentions(inside), None) and not ANY.search(inside) else " " * len(inside)
    text = OPEN_QUOTE.sub(lambda m: m[0][:14] + " " * (len(m[0]) - 14), QUOTED.sub(blank, text))
    return text


def _is_power(text: str, one: Mention, own_act: bool) -> bool:
    """ "In exercise of the powers of section 12 of the Act" alters nothing."""
    if one.label.kind != "clause":
        return bool(re.search(r"(?:as per|given in|specified in|according to|के अनुसार)\s+(?:the\s+)?$", text[:one.start], re.I))
    if not own_act and (KIND_OF["clause"].match(one.word) and re.match(r"sections?$|धारा$", one.word, re.I) or OF_AN_ACT.match(text[one.end:one.end + 60])):
        return True
    return bool(UNDER_POWER.search(text[max(0, one.start - 90):one.start]))


def _labels(unit: str, own_act: bool) -> list[Mention]:
    """What an instruction names before it says what is done; without a word of doing nothing counts."""
    plain = _without_quotes(unit)
    doing = ANY.search(plain)
    if not doing:
        return []
    found = [one for one in mentions(plain) if not _is_power(plain, one, own_act)]
    last = max((m.end() for m in ANY.finditer(plain)), default=0)
    before = [one for one in found if one.start < last]
    title = re.match(r"[\s\d.()\"“\[]*(?:amendment|substitution|insertion|omission|addition|modification|deletion|revision)s?\s+(?:of|in|to)\b", plain, re.I)
    return before or (found[:1] if title or found and found[0].start < 220 else [])


def _full(unit: str, one: Mention) -> Label:
    """ "sub-rule (3) of rule 47" is rule 47(3)."""
    if one.label.kind == "clause" and (sub := SUB_BEFORE.search(unit[max(0, one.start - 60):one.start])):
        steps = [step.lower() for step in re.findall(r"[0-9A-Za-z]+", sub[1])]
        return Label("clause", ".".join([one.label.number, *steps]))
    return one.label


def ties_of(pieces: Sequence[Piece], *, own_act: bool = False) -> list[Tie]:
    out: dict[tuple[int, Label], Tie] = {}
    current: list[Label] = []
    in_columns = 0  # pieces since a table with "existing" and "proposed" began
    for piece in sorted((p for p in pieces if p.kind != "page"), key=lambda p: p.seq):
        made: list[Label] = []
        last_step = piece.heading.split(" > ")[-1]
        units = [*([last_step] if ANY.search(last_step) else []), *UNIT.split(piece.body)]
        if piece.kind == "table":
            in_columns = 3 if OLD_AND_NEW.search(piece.body[:500]) else max(0, in_columns - 1)
            made = _rows(piece, out) if in_columns else []
        for n, unit in enumerate(units):
            if len(unit) < 6 or piece.kind == "table" and in_columns:
                continue
            some = _labels(f"{unit} {units[n + 1]}" if n + 1 < len(units) and re.search(r"[:,\-–—]\s*$", unit) and not ANY.search(unit) else unit, own_act)
            for one in some:
                label = _full(unit, one)
                out.setdefault((piece.id, label), Tie(piece.id, label, _action(unit) or "change", re.sub(r"\s+", " ", unit).strip()[:160]))
                made.append(label)
        if made:
            current = list(dict.fromkeys(made))[-2:]
        else:
            for label in current:
                out.setdefault((piece.id, label), Tie(piece.id, label, "new_text", f"the new words for {label}"))
    return list(out.values())


def _rows(piece: Piece, out: dict[tuple[int, Label], Tie]) -> list[Label]:
    made = []
    for row in piece.body.split("\n"):
        cells = [cell.strip() for cell in row.strip(" |").split("|")]
        if len(cells) < 2 or set(row) <= set("|- "):
            continue
        labels = [m.label for cell in cells[:3] for m in mentions(cell[:200])][:3] or [Label("clause", hit[1]) for cell in cells[:3] if (hit := ROW_NUMBER.search(cell[:60]))][:1]
        for label in labels:
            out.setdefault((piece.id, label), Tie(piece.id, label, _action(row) or "replace", re.sub(r"\s+", " ", row).strip()[:160]))
            made.append(label)
    return made


def instructions(ties: Sequence[Tie]) -> list[Tie]:
    return [tie for tie in ties if tie.action != "new_text"]

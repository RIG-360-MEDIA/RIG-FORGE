"""What does a changing paper alter? "In rule 12(3), for the words ... shall be substituted", "Amendment of Annexure II", or a table with "existing" beside "proposed".
Every instruction gets the label of what it alters. The passages after it hold its new words and belong to it, until the next instruction.
A sentence that only names a rule ("fees as per Annexure II shall be added to the amount") alters nothing: the label must stand where an instruction has it."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace

from .anchors import Piece
from .labels import Label, Mention, mentions, titles_in

DOING = {
    "replace": r"substituted|replaced|read as|corrected|प्रतिस्थापित|स्थापित|पढ़ा|रखे? जा",
    "delete": r"omitted|deleted|removed|withdrawn|विलोपित|हटाया|हटा दिया|लोप",
    "insert": r"inserted|added|appended|introduced|incorporated|अंतःस्थापित|अन्तःस्थापित|अंत:स्थापित|अन्त:स्थापित|जोड़[ाीे]|जोडा|बढ़ाया",
    "change": r"amended|modified|revised|re-?numbered|re-?lettered|re-?numbered|altered|relaxed|संशोधित|संशोधन",
}
HEADS = {"replace": r"substitution|replacement|प्रतिस्थापन", "delete": r"omission|deletion|विलोपन", "insert": r"insertion|addition|अंतःस्थापन|अन्तःस्थापन",
         "change": r"amendments?|modifications?|revision|alteration|corrigendum|संशोधन"}
WORD = {name: re.compile(f"{DOING[name]}|{HEADS[name]}", re.I) for name in DOING}
HINDI = r"[ऀ-ॿ]"
DONE = re.compile(r"\b(?:shall|should|may|will|must|is|are|be|been|stands?|to be|hereby|and|or)\W+(?:\w+\W+){0,3}?(?:" + "|".join(DOING.values()) + r")|(?:"
                  + "|".join(word for words in DOING.values() for word in words.split("|") if re.match(HINDI, word)) + ")", re.I)
HEAD = re.compile(r"^[\s\W]*(?:\(?(?:\d{1,3}(?:\.\d{1,2})*|[ivxlc]{1,6}|[a-zA-Z]{1,2})[.):\-–]+\W*)?(?:new\s+)?(?:" + "|".join(HEADS.values()) + r")\s*(?:of|in|to|का|:|-|–)?\s*(?:the\s+)?(?:new\s+|existing\s+)?", re.I)
HINDI_HEAD = re.compile(r"^\W{0,6}(?:का|में|के)?\s*(?:.{0,25}?(?:का|में)\s*)?(?:संशोधन|प्रतिस्थापन|विलोपन|अंतःस्थापन|अन्तःस्थापन)")
IN_FRONT = re.compile(r"(?:^|[;:.,|।()\-–—]|\b(?:rules?|regulations?|bye-?\s?laws?|act|code|principal|said|existing|rules,?\s*(?:19|20)\d\d)\W)\W*(?:\W|\b(?:(?:clause|item|entry|para|paragraph|part|serial|row)\W{1,3}(?:no\W+)?[0-9A-Za-z]{1,4}|in|after|before|for|below|under|to|the|existing|said|principal|above|of|at|and|new|with|clause|entry|provision|provisions|table|sub|note|heading|title|marginal|serial|item|words?|figures?|column|proviso|explanation)\b)*$", re.I)
LEANS_ON = re.compile(r"(?:as per|given (?:in|under)|specified (?:in|under)|mentioned (?:in|under)|prescribed (?:in|under|by)|provided (?:in|under|by)|defined (?:in|under)|laid down (?:in|under)|accordance with|subject to|(?:referred|conforming|relating) to(?: in| under)?|pursuant to|conferred (?:by|under)|vested (?:by|in|under)|powers? (?:of|under|in)|exercise of.{0,60}|required (?:in|by|under)|made under|under|read with|see|refer|vide|by virtue of|within the meaning of|contained in|purposes? of|appended to|के अनुसार|के अंतर्गत|के अधीन)\W+(?:the\s+)?(?:provisions? of\s+)?(?:the\s+)?(?:said\s+)?(?:sub\W?\s?\w+\W+\(?\w+\)?\s+(?:of|in)\s+(?:the\s+)?)?$", re.I)
AFTER_LEANS = re.compile(r"^\W*(?:\([^)]{1,6}\)\W*)*(?:के अनुसार|के अंतर्गत|के अन्तर्गत|के अधीन|द्वारा प्रदत्त|की शक्ति|(?:[^.;\n]{0,45}?\b(?:Act|Ordinance|Code)\b(?!\W*(?:,|in|after|for|the following|shall)))|[^.;\n]{0,30}अधिनियम)", re.I)
QUOTED = re.compile(r"[\"“”„‟]([^\"“”„‟]{3,}?)[\"“”„‟]|‘‘(.{3,}?)’’", re.S)
OPEN_QUOTE = re.compile(r"(?:namely|as follows|as under|with the following|the following)\s*[,:;.\-–—]*\s*[\"“„‘'].*$|[:\-–—]\s*[\"“„].*$", re.I | re.S)
UNIT = re.compile(r"(?<=[;.।])\s+(?=[A-Z(\[0-9ऀ-ॿ])|\n+")
SUB_BEFORE = re.compile(r"(?:sub-?\s?(?:rule|regulation|clause|section|para|bye-?\s?law)s?|clauses?|item|entry|उप-?\s?(?:नियम|विनियम|धारा|खण्ड))\s*(?:no\.?\s*)?[-–]?((?:\(\s?[0-9A-Za-z]{1,5}\s?\)\s?)+)\W*(?:of|in|to|under)\s+(?:the\s+)?(?:said\s+)?$", re.I)
OLD_AND_NEW = re.compile(r"\b(?:existing|present|prevailing|current|original|instead of|as it is|for)\b.*(?:propos|amend|modif|revis|substitut|\bnew\b|\bread\b|sanction)|(?:वर्तमान|प्रचलित|मूल|विद्यमान).*(?:संशोधित|प्रस्तावित|संशोधन)", re.I | re.S)
NUMBER_HEAD = re.compile(r"clause|rule|regulation|bye-?\s?law|para|section|table|provision|reg\b|नियम|विनियम|उपविधि|धारा", re.I)
ROW_NUMBER = re.compile(r"^\W*(\d{1,3}(?:\.\d{1,3}){0,5}(?:\s?\([0-9a-z]{1,4}\)){0,3})(?![\d.]*\s?(?:m\b|mtr|met|sq|%|ha\b))", re.I)
OF_A_PART = re.compile(r"^\W*(?:\([^)]{1,6}\)\W*)*(?:of|in|under|to)\s+(?:the\s+)?(?:said\s+)?(?:\w+\s+schedule|(?:schedule|annexures?|appendix|form|table)\b)|^\W*(?:of|in)\s+(?:the\s+)?(?:G\.?\s?O|government order|circular|memo)", re.I)
EARLY = 260  # an instruction names what it alters at its beginning
NEXT = re.compile(r"^\W*(?:\w{1,4}\W+)?(?:in|for|after)\s+(?:the\s+)?(?:rule|regulation|section|bye-?\s?law|appendix|annexure|schedule|table)\b", re.I)  # an instruction of its own
THINGS = r"(?:words?|figures?|expressions?|letters?|brackets?|symbols?|signs?|numbers?|entry|sentence)"
QUOTES_OLD = re.compile(rf"\b(?:for|after|before|in place of|instead of)\s+(?:the\s+)?(?:existing\s+)?{THINGS}[^\"“”;.]{{0,50}}[\"“](?P<old>[^\"“”]{{8,220}})[\"”]", re.I)
PARAGRAPH = re.compile(r"para", re.I)
OWN_PARAGRAPHS = ("appendix", "annexure", "schedule")
WAS = re.compile(r"\b(?:existing|present|prevailing|current|original|as it is)\b|वर्तमान|प्रचलित|मूल|विद्यमान", re.I)
STEP = re.compile(r"^\W*\(?(?:[ivx]{1,5}|[a-z]|\d{1,2})[).]\s", re.I)  # "(ii) para 4 ...": a step of the instruction before it
SEE = re.compile(r"^[^)।;\n]{0,24}देखि")
FAR = 330  # letters between the label and what is done with it


@dataclass(frozen=True)
class Tie:
    piece: int
    label: Label
    action: str
    said: str
    old: tuple[str, ...] = ()  # words of the rule that the instruction quotes: they must stand where it points
    vague: bool = False  # only a heading ("Amendment of section 3") or a bare "para 4": the place can not be certain
    row: str = ""  # the whole row, when a table of old and new texts says it: its first number may be a mere serial number


def _action(*texts: str) -> str:
    """The first word of doing after the label, else the first one at all."""
    for text in texts:
        hits = [(hit.start(), name) for name, sign in WORD.items() if (hit := sign.search(text))]
        if hits:
            return min(hits)[1]
    return "change"


def _without_quotes(text: str) -> str:
    """The new words themselves may name other rules. Letters keep their place."""
    text = OPEN_QUOTE.sub(lambda m: m[0][:14] + " " * (len(m[0]) - 14), QUOTED.sub(lambda m: " " * len(m[0]), text))
    return text


def _old_words(unit: str) -> list[str]:
    """ "for the words "A", the words "B" shall be substituted": A stands in the rule today, B does not."""
    return [re.sub(r"\s+", " ", hit["old"]).strip() for hit in QUOTES_OLD.finditer(unit)]


def _is_step(plain: str, one: Mention) -> bool:
    """ "clause (2)", "sub-rule (3)": a step inside the rule spoken of, not a rule of its own."""
    return one.label.kind == "clause" and (bool(re.match(r"\w+[^\w(]*\(", plain[one.start:one.end]))
                                           or bool(re.search(r"(?:sub|उप)[-\s]{0,3}$", plain[:one.start], re.I)))


def _labels(unit: str, own_act: bool) -> list[Mention]:
    """What an instruction names in the place where an instruction has it."""
    plain = _without_quotes(unit)
    done = [hit.start() for hit in DONE.finditer(plain)]
    head = HEAD.match(plain)
    out = []
    for one in mentions(plain):
        if one.label.kind == "clause" and not own_act and re.match(r"sections?$|धारा$", one.word, re.I) or _is_step(plain, one):
            continue
        if one.start > EARLY or one.label.kind == "clause" and OF_A_PART.match(plain[one.end:one.end + 60]):  # "clause 2 of the Fourth Schedule": the schedule is altered
            continue
        if one.label.kind == "clause" and re.search(r"\bbye-?\s?law\W+[A-Z]\W?\d", plain[max(0, one.start - 90):one.start], re.I):
            continue  # "In Bye-law A2.58, clause 1": a step again
        if PARAGRAPH.match(one.word) and any(m.label.kind == "clause" and not PARAGRAPH.match(m.word) and m.start < one.start for m in out):
            continue  # "In Clause 2.14.2, after paragraph 5"
        if PARAGRAPH.match(one.word) and any(m.label.kind in OWN_PARAGRAPHS and m.start < one.start for m in out):
            continue  # "in Appendix XI, for paragraph 6": the paragraph of the appendix
        if SEE.match(plain[one.end:one.end + 40]):
            continue  # "Form B (see rule 3)" in Hindi: the title of the form
        if re.search(r"\bof\s+(?:the\s+)?G\.?\s?O\b", plain[one.end:one.end + 80]):
            continue
        before = plain[max(0, one.start - 160):one.start]
        if LEANS_ON.search(before) or AFTER_LEANS.match(plain[one.end:one.end + 70]) and not own_act:
            continue
        in_head = head and one.start - head.end() < 60 or one.start < 25 and HINDI_HEAD.match(plain[one.end:one.end + 60])
        if in_head or IN_FRONT.search(before) and any(0 <= spot - one.end < FAR for spot in done):
            out.append(one)
    return out


def _full(unit: str, one: Mention) -> Label:
    """ "sub-rule (3) of rule 47" is rule 47(3)."""
    if one.label.kind == "clause" and (sub := SUB_BEFORE.search(unit[max(0, one.start - 60):one.start])):
        return Label("clause", ".".join([one.label.number, *(step.lower() for step in re.findall(r"[0-9A-Za-z]+", sub[1]))]))
    return one.label


def ties_of(pieces: Sequence[Piece], *, own_act: bool = False) -> list[Tie]:
    out: dict[tuple[int, Label], Tie] = {}
    current: list[Label] = []
    columns: tuple[int, int, int | None] | None = None  # a table with "existing" and "proposed": how many columns, which one has the number, which one the old text
    named: set[Label] = set()  # annexures and tables that some instruction speaks of
    for piece in sorted((p for p in pieces if p.kind != "page"), key=lambda p: p.seq):
        made: list[Label] = []
        if piece.kind == "table":
            columns = _columns(piece.body) or (columns if columns and _width(piece.body) == columns[0] else None)
            made = _rows(piece, columns[1], columns[2], out) if columns else []
        else:
            made = _sentences(piece, own_act, out, bool(current) and current[-1].kind in OWN_PARAGRAPHS)
            named |= {label for label in made if label.kind != "clause"}
        if made:
            current = list(dict.fromkeys(made))[-2:]
            continue
        own = [label for label, _ in titles_in(piece.heading.split(" > ")[-1], ("schedule", "annexure", "appendix", "form"))[:1]]
        for label in own if set(own) & named else current:
            out.setdefault((piece.id, label), Tie(piece.id, label, "new_text", f"the new words for {label}"))
    spoken = {(one.label.kind, one.label.number.split(".")[0]) for one in out.values() if one.action != "new_text" and not _only_heading(one)}
    return [one for one in out.values() if not (_only_heading(one) and (one.label.kind, one.label.number.split(".")[0]) in spoken)]


def _only_heading(tie: Tie) -> bool:
    """ "Amendment of section 3." in the margin, while "In section 3, for ... shall be substituted" stands in the text."""
    return tie.vague and not tie.row and tie.action != "new_text" and not DONE.search(tie.said)


def _sentences(piece: Piece, own_act: bool, out: dict[tuple[int, Label], Tie], in_annexure: bool = False) -> list[Label]:
    made: list[Label] = []
    units = [unit for unit in (piece.heading.split(" > ")[-1], *UNIT.split(piece.body)) if len(unit) > 5]
    n = 0
    old: dict[Label, list[str]] = {}
    while n < len(units):
        unit = units[n]
        while n + 1 < len(units) and len(unit) < 400 and re.search(r"[:,\-–—]\s*$|\b\d+\.$|\bno\.$", unit, re.I) and not DONE.search(unit) and not NEXT.match(units[n + 1]):  # "In rule 12, -" goes on in the next line
            n += 1
            unit = f"{unit} {units[n]}"
        n += 1
        for one in _labels(unit, own_act):
            if PARAGRAPH.match(one.word) and STEP.match(unit) and (made[-1].kind in OWN_PARAGRAPHS if made else in_annexure):
                continue  # "2. In Appendix V, (i) ...; (ii) para 4 shall be omitted": the paragraph of the appendix
            label = _full(unit, one)
            out.setdefault((piece.id, label), Tie(piece.id, label, _action(_without_quotes(unit)[one.end:], _without_quotes(unit)), re.sub(r"\s+", " ", unit).strip()[:160], vague=bool(PARAGRAPH.match(one.word)) or not DONE.search(unit)))
            made.append(label)
        if made and (words := _old_words(unit)):  # also those of the steps (a), (b) that follow
            old.setdefault(made[-1], []).extend(words)
    for label, words in old.items():
        if (piece.id, label) in out:
            out[piece.id, label] = replace(out[piece.id, label], old=tuple(words[:6]))
    return made


def _cells(row: str) -> list[str]:
    return [cell.strip() for cell in row.strip().strip("|").split("|")]


def _width(body: str) -> int:
    return max((len(_cells(row)) for row in body.split("\n") if "|" in row), default=0)


def _columns(body: str) -> tuple[int, int, int | None] | None:
    head = " ".join([row for row in body.split("\n") if row.strip()][:3])
    if not OLD_AND_NEW.search(head[:600]):
        return None
    for row in [row for row in body.split("\n") if "|" in row][:3]:
        cells = _cells(row)
        spot = next((n for n, cell in enumerate(cells) if NUMBER_HEAD.search(cell) and len(cell) < 60), None)
        if spot is not None and len(cells) > 1:
            return _width(body), spot, next((n for n, cell in enumerate(cells) if n != spot and WAS.search(cell) and len(cell) < 90), None)
    return None


def _opening(cell: str) -> tuple[str, ...]:
    """The first words of the old text in a row, without its number: they must stand in the rule."""
    words = re.sub(r"^[\W\d]+(?:\([^)]{1,5}\)\W*)*", "", cell).split()[:14]
    return (" ".join(words),) if len(words) >= 6 and "(unclear)" not in words else ()


def _rows(piece: Piece, spot: int, was: int | None, out: dict[tuple[int, Label], Tie]) -> list[Label]:
    made = []
    for row in piece.body.split("\n"):
        cells = _cells(row)
        if len(cells) <= spot or len(cells) < 2 or set(row) <= set("|- :") or OLD_AND_NEW.search(row[:200]) and NUMBER_HEAD.search(row[:120]) and not ROW_NUMBER.match(cells[0]):
            continue
        if sum(bool(re.fullmatch(r"\W*\d?(?:\W*\(unclear\))?\W*", cell)) for cell in cells) == len(cells):
            continue  # the row that only counts the columns
        cell = cells[spot][:160]
        cell = cell.split(" or ")[0] if "(unclear)" in cell else cell  # two readings of one number
        labels = [m.label for m in mentions(cell) if not _is_step(cell, m)][:3] or [Label("clause", m.label.number) for hit in [ROW_NUMBER.match(cell)] if hit for m in mentions(f"rule {hit[1]}", ("clause",))][:1]
        old = _opening(cells[was]) if was is not None and was < len(cells) else ()
        for label in labels:
            out.setdefault((piece.id, label), Tie(piece.id, label, _action(cells[-1][:80]) if WORD["delete"].search(cells[-1][:80]) else "replace", re.sub(r"\s+", " ", row).strip()[:160], old=old, row=row[:1500]))
            made.append(label)
    return made

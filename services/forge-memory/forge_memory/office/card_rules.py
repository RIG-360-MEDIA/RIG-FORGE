"""What a program can find on the card of an office file: from its name, its folders and the words on its first pages.

Nothing here asks a model. Every value says where it came from and how sure it is; below GUESS it is only a guess."""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date

from .card_text import read_inside

GUESS = 0.8  # below this a value is shown and used as a guess, never as a fact
LONGEST = 200


@dataclass(frozen=True)
class Field:
    field: str
    value: str
    source: str  # name, folder, title block, letter head, inside a zip, words inside, drive list, fingerprint, ai guess
    sure: float
    page: int | None = None


@dataclass(frozen=True)
class FileFacts:
    """What the database holds about one file."""

    name: str
    folders: tuple[str, ...]
    kind: str  # pdf, word, excel, drawing, picture ...
    pages: tuple[tuple[int, str], ...] = ()  # words of the first pages
    dated: date | None = None
    size: int | None = None

    @property
    def stem(self) -> str:
        return self.name.rsplit(".", 1)[0] if "." in self.name else self.name

    @property
    def ending(self) -> str:
        return self.name.rsplit(".", 1)[-1].lower() if "." in self.name else ""


_SEP = re.compile(r"[_]+")
STAGES = (("as built", re.compile(r"\bas[ -]?built\b", re.I)),
          ("working drawing", re.compile(r"\b(working(\s+(drawings?|dwgs?|set))?|gfc|good for construction|wd)\b", re.I)),
          ("tender", re.compile(r"\btenders?\b", re.I)),
          ("submission", re.compile(r"\b(submissions?|sanction drawings?)\b", re.I)),
          ("concept", re.compile(r"\b(concept|schematic|option ?\d*|proposal)\b", re.I)))
# type of paper: (value, words, how sure when the words stand in the name, in a folder)
TYPES = (("minutes", re.compile(r"\b(minutes|mom)\b", re.I)),
         ("cost sheet", re.compile(r"\b(boq|b\.o\.q|estimates?|estimation|costing|cost sheet|rate analysis|quantity|quantities)\b", re.I)),
         ("bill", re.compile(r"\b(invoices?|bills?|ra bill|proforma)\b", re.I)),
         ("contract", re.compile(r"\b(agreement|contract|work order|mou)\b", re.I)),
         ("approval", re.compile(r"\b(approvals?|sanction(ed)?|noc|occupancy|permit|completion certificate)\b", re.I)),
         ("render", re.compile(r"\b(renders?|renderings?|3d views?|walkthrough|v-?ray|lumion|enscape)\b", re.I)),
         ("letter", re.compile(r"\b(letters?|correspondence)\b", re.I)))
SUBJECTS = (("site plan", r"site\s*plan|master\s*plan|layout plan"), ("floor plan", r"floor\s*plan|typical plan|\bplans?\b"),
            ("section", r"sections?"), ("elevation", r"elevations?|facade"), ("electrical", r"electrical|lighting|power layout|switch"),
            ("plumbing", r"plumbing|drainage|sanitary|water supply"), ("structural", r"structur\w*|column layout|beam|slab reinforcement|footing|foundation"),
            ("ceiling", r"ceiling|rcp"), ("flooring", r"flooring|tile layout"), ("toilet", r"toilets?|washrooms?|bath"),
            ("furniture", r"furniture"), ("landscape", r"landscape"), ("door window", r"door|window|joinery"), ("staircase", r"stair(case)?s?"),
            ("fire", r"fire"), ("air conditioning", r"hvac|air.?condition\w*"))
SUBJECT = tuple((name, re.compile(rf"(?<![a-z])(?:{words})(?![a-z])", re.I)) for name, words in SUBJECTS)
FLOORS = (("basement", r"basement"), ("stilt", r"stilt"), ("ground floor", r"ground\s*floor|\bgf\b|\bg\.f\b"), ("first floor", r"first\s*floor|\b1st\s*floor|\bff\b"),
          ("second floor", r"second\s*floor|\b2nd\s*floor|\bsf\b"), ("third floor", r"third\s*floor|\b3rd\s*floor"), ("terrace", r"terrace|roof plan"),
          ("typical floor", r"typical\s*floor"))
FLOOR = tuple((name, re.compile(rf"(?<![a-z0-9])(?:{words})(?![a-z])", re.I)) for name, words in FLOORS)
BLOCK = re.compile(r"(?<![a-z])(block|tower|wing)[ \-_:]*([A-H]|\d{1,2})(?![a-z0-9])", re.I)
REVISION = re.compile(r"(?<![a-z0-9])(?:rev(?:ision)?|r)[ .\-#]?(\d{1,2})(?![a-z0-9])", re.I)
SHEET = re.compile(r"(?<![a-z0-9])((?:A|AR|AD|WD|ID|S|ST|E|EL|P|PL|M|L|LS|FF)-\d{2,4}[A-Z]?)(?![a-z0-9])", re.I)
MONTHS = {name: n for n, name in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}
NAME_DATE = re.compile(r"(?<!\d)(?:(\d{4})[-._](\d{1,2})[-._](\d{1,2})|(\d{1,2})[-._](\d{1,2})[-._](\d{4}|\d{2}))(?!\d)")


def day_of(year: int, month: int, day: int) -> str | None:
    year += 2000 if year < 100 else 0
    try:
        found = date(year, month, day)
    except ValueError:
        return None
    return found.isoformat() if 1980 <= year <= 2040 else None


def name_date(text: str) -> str | None:
    for found in NAME_DATE.finditer(text):
        y, m, d, d2, m2, y2 = found.groups()
        value = day_of(int(y), int(m), int(d)) if y else day_of(int(y2), int(m2), int(d2))  # day comes first here
        if value:
            return value
    return None


def plain(text: str) -> str:
    return _SEP.sub(" ", text)


def first(table: Iterable[tuple[str, re.Pattern]], text: str) -> str | None:
    return next((name for name, words in table if words.search(text)), None)


def _from_name(f: FileFacts) -> Iterable[Field]:
    stem = plain(f.stem)
    if found := REVISION.search(stem):
        yield Field("revision", f"R{int(found[1])}", "name", 0.9)
    if f.kind in ("drawing", "pdf") and (found := SHEET.search(stem)):
        yield Field("sheet_number", found[1].upper(), "name", 0.7)
    if value := name_date(stem):
        yield Field("date_on_paper", value, "name", 0.7)
    if value := first(SUBJECT, stem):
        yield Field("subject", value, "name", 0.85)
    if value := first(FLOOR, stem):
        yield Field("floor", value, "name", 0.85)
    if found := BLOCK.search(stem):
        yield Field("block", f"{found[1].lower()} {found[2].upper()}", "name", 0.85)


def _from_folders(f: FileFacts) -> Iterable[Field]:
    for depth, folder in enumerate(reversed(f.folders)):  # the nearest folder says most
        text = plain(folder)
        if value := first(STAGES, text):
            yield Field("stage", value, "folder", 0.85 if depth < 3 else 0.8)
            break
    for folder in reversed(f.folders):
        if value := first(TYPES, plain(folder)):
            yield Field("doc_type", value, "folder", 0.7)
            break


def _kind(f: FileFacts) -> Iterable[Field]:
    stem = plain(f.stem)
    if value := first(TYPES, stem):
        yield Field("doc_type", value, "name", 0.85)
    if value := first(STAGES, stem):
        yield Field("stage", value, "name", 0.85)
    if f.kind == "drawing":
        yield Field("doc_type", "drawing", "drive list", 0.9)
    elif f.kind == "picture":
        yield Field("doc_type", "photo", "drive list", 0.5)  # photo or render: only a look can tell


def best(found: Iterable[Field]) -> list[Field]:
    """One value for each field: the surest, and of two as sure the one found first."""
    kept: dict[str, Field] = {}
    for one in found:
        value = " ".join(one.value.split())[:LONGEST].strip(" ,;:-|")
        if value and (one.field not in kept or one.sure > kept[one.field].sure):
            kept[one.field] = Field(one.field, value, one.source, one.sure, one.page)
    return list(kept.values())


def card_of(f: FileFacts) -> list[Field]:
    inside = list(read_inside(f))
    return best([*inside, *_kind(f), *_from_name(f), *_from_folders(f)])


def line_of(card: Sequence[Field], *, project: str = "", newest: bool | None = None) -> str:
    """The one line that stands in front of each passage: facts only, no people."""
    facts = {one.field: one.value for one in card if one.sure >= GUESS}
    drawing = [f"sheet {facts['sheet_number']}" if "sheet_number" in facts else "", facts.get("sheet_title", "") or facts.get("subject", ""),
               facts.get("floor", ""), facts.get("block", ""), f"scale {facts['scale']}" if "scale" in facts else ""]
    parts = [f"Project: {project}" if project else "", facts.get("doc_type", ""), ", ".join(part for part in drawing if part),
             " ".join(part for part in (facts.get("revision", ""), "newest" if newest else "older version" if newest is False else "") if part),
             facts.get("stage", ""), f"dated {facts['date_on_paper']}" if "date_on_paper" in facts else ""]
    return " | ".join(part for part in parts if part)[:300]

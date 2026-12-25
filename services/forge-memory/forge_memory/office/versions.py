"""Which saved files are versions of one thing, and which of them is the newest.

Files are one group when they lie in the same place (folders like "old" do not count), have the same kind and the same name
once revision, date and copy marks are taken off. A newest one told only by the day of the file is a guess."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date

from .card_rules import REVISION, name_date

SKIP = frozenset({"picture", "video", "sound"})
SPARE = re.compile(r"^(old|olds|back ?up|archive|superseded|previous|prev|copy|copies|recovery|not to use|r\d{1,2}|rev ?\d{1,2}|\d{1,2}[-._]\d{1,2}[-._]\d{2,4})$", re.I)
MARKS = re.compile("|".join((
    r"\.\d{4}(?=$)",  # saved again by the program
    r"\(\d{1,2}\)",
    r"(?<![a-z0-9])(?:rev(?:ision)?|r|v|ver|version)[ .\-#]?\d{1,2}(?![a-z0-9])",
    r"(?<!\d)(?:\d{4}[-._]\d{1,2}[-._]\d{1,2}|\d{1,2}[-._]\d{1,2}[-._](?:\d{4}|\d{2}))(?!\d)",
    r"(?<![a-z])(?:copy|final|latest|new|old|backup|recovered|recovery|updated|revised|modified|autosave)(?![a-z])",
)), re.I)
CAMERA = re.compile(r"^(img|dsc|dscn|vid|pxl|screenshot|whatsapp.*|image|photo|scan|untitled|drawing|drg|dwg|new|sheet|page|doc|document|book|file)?[ \-.\d]*$", re.I)


@dataclass(frozen=True)
class Saving:
    item: int
    server: str
    folders: tuple[str, ...]
    name: str
    kind: str
    dated: date | None
    revision: int | None = None  # from the title block, when the name has none


@dataclass(frozen=True)
class Version:
    group: str
    newest: bool
    rank: int  # 1 is the newest
    why: str  # revision, date in the name, day of the file
    sure: float


def stem_of(name: str) -> str:
    stem = (name.rsplit(".", 1)[0] if "." in name else name).replace("_", " ")
    while (cut := MARKS.sub(" ", stem).strip(" -.")) != stem:
        stem = cut
    return " ".join(stem.casefold().replace("-", " ").split())


def key_of(s: Saving) -> str | None:
    stem = stem_of(s.name)
    if s.kind in SKIP or len(stem) < 3 or CAMERA.match(stem):
        return None
    folders = [f for f in s.folders if not SPARE.match(f.replace("_", " ").strip())]
    ending = s.name.rsplit(".", 1)[-1].casefold() if "." in s.name else ""
    return "\0".join((s.server.casefold(), "/".join(folders).casefold(), ending, stem))


def _revision(s: Saving) -> int | None:
    found = REVISION.search(s.name.rsplit(".", 1)[0].replace("_", " "))
    return int(found[1]) if found else s.revision


def _ranked(group: list[Saving]) -> tuple[list[Saving], str, float]:
    """(newest first, why, how sure)"""
    day = {s.item: s.dated or date.min for s in group}
    revisions = {s.item: _revision(s) for s in group}
    if all(r is not None for r in revisions.values()) and len(set(revisions.values())) > 1:
        ordered = sorted(group, key=lambda s: (revisions[s.item], day[s.item]), reverse=True)
        return ordered, "revision", 0.9 if day[ordered[0].item] == max(day.values()) else 0.8
    named = {s.item: name_date(s.name) for s in group}
    if all(named.values()) and len(set(named.values())) > 1:
        return sorted(group, key=lambda s: (named[s.item], day[s.item]), reverse=True), "date in the name", 0.85
    ordered = sorted(group, key=lambda s: (day[s.item], revisions[s.item] or 0, -len(s.name)), reverse=True)
    alone = len(ordered) < 2 or day[ordered[0].item] != day[ordered[1].item]
    return ordered, "day of the file", 0.7 if alone else 0.4


def newest_of(savings: Iterable[Saving]) -> dict[int, Version]:
    """Only files that have at least one other version get an answer."""
    groups: dict[str, list[Saving]] = {}
    for s in savings:
        if key := key_of(s):
            groups.setdefault(key, []).append(s)
    found = {}
    for key, group in groups.items():
        if len(group) < 2:
            continue
        ordered, why, sure = _ranked(group)
        mark = hashlib.sha256(key.encode()).hexdigest()[:20]
        found.update({s.item: Version(mark, n == 0, n + 1, why, sure) for n, s in enumerate(ordered)})
    return found

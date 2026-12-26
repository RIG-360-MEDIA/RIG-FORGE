"""Find pictures of the office by what they show, and by the names of their folders. The search copy only suggests; the database decides who may see one."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Protocol

import numpy as np
import psycopg
from qdrant_client import models as m

from ..index.store import IndexStore
from .office import Person
from .shut import is_shut, shut_for_any

BUILD, LOOKS = "pictures", "looks"
POOL = 60
WANTED = re.compile(r"\b(photos?|photographs?|pictures?|pics?|images?|renders?|renderings?|snaps?|foto|tasveer(?:en)?|visuals?)\b|फ़?ोटो|फोटो|तस्वीर|चित्र", re.I)
# Words of the asking, not of the picture.
ASKING = re.compile(r"\b(please|pls|show|give|find|send|get|share|want|need|see|me|us|i|we|you|can|could|do|does|have|has|any|all|some|the|an?|of|our|your|my|from|for|in|on|at|with|and|or|to|is|are|"
                    r"there|which|what|where|that|this|those|these|latest|recent|old|new|office|project|site|house|building|folder|drive|"
                    r"dikhao|dikhaiye|dikha|do|dijiye|bhejo|chahiye|mujhe|hamare|hamari|humare|ka|ki|ke|ko|mein|me|se|wala|wali|wale|koi|sab|hai|hain|aur)\b|"
                    r"दिखाओ|दिखाइए|दिखाएं|मुझे|हमारे|हमारी|चाहिए|भेजो", re.I)
SHOWN = re.compile(r"\b(show|find|give|send|get|share|see|look(?:ing)? for|any|dikhao|dikhaiye|dikha|bhejo|chahiye)\b|दिखा|भेजो|चाहिए|^\W*(?:\w+\W+){0,3}?(?:photos?|pictures?|images?|renders?|photographs?|pics?)\b", re.I)
# With one of these the question wants more than pictures.
# What kind of file is wanted. Nothing of this: photos, renders and scans.
KINDS = {
    "drawing": re.compile(r"\b(drawings?|dwgs?|dxf|cad|autocad|naksh[ae]|(?:floor |site |working |electrical |plumbing |structural |section |elevation )(?:plans?|layouts?|details?)|elevations?|section drawings?)\b|नक्श", re.I),
    "model": re.compile(r"\b(revit|rvt|sketchup|skp|rhino|ifc|bim|(?:3 ?d )?models?)\b|मॉडल", re.I),
    "video": re.compile(r"\b(videos?|films?|clips?|walk ?throughs?|recordings?|mp4)\b|वीडियो", re.I),
    "design": re.compile(r"\b(psds?|photoshop files?)\b", re.I),
}
MORE = re.compile(r"\b(rules?|bye?.?laws?|code|allowed|permitted|permissible|required?|mandatory|minimum|maximum|min|max|how (?:many|much|high|wide|big|long|far)|why|who|when|kitn\w+|kyun?|kaun|kab|niyam|"
                  r"approved?|cost|price|fee|size|area|distance|explain|summar\w+|compare)\b|नियम|कितन|न्यूनतम|अधिकतम|क्यों|कौन|कब", re.I)
FILE = re.compile(r"\b(drawings?|dwgs?|dxf|cad|autocad|naksh[ae]|files?)\b|नक्श[ाेा]?", re.I)
TELLING = re.compile(r"[^\W\d_]{4,}|\d{3,}")


class Eyes(Protocol):
    name: str

    def words(self, texts: Sequence[str]) -> np.ndarray: ...


@dataclass(frozen=True, slots=True)
class Picture:
    id: int
    hash: str
    place: str
    name: str
    taken: date | None
    changed: date
    wide: int
    high: int

    @property
    def folder(self) -> str:
        return " / ".join(part for part in self.place.split("/")[1:-1] if part)


def only_pictures(question: str) -> bool:
    """Nothing but pictures is wanted: no paper has to be read for that."""
    return bool((WANTED.search(question) or kinds_wanted(question)) and SHOWN.search(question) and not MORE.search(question))


def kinds_wanted(question: str) -> tuple[str, ...]:
    """The kinds of file that are asked for besides photos. 'Photos of the model' are photos."""
    return () if WANTED.search(question) else tuple(kind for kind, words in KINDS.items() if words.search(question))


def _without_kind(question: str) -> str:
    left = WANTED.sub(" ", question)
    for kind in kinds_wanted(question):
        left = FILE.sub(" ", left) if kind == "drawing" else KINDS[kind].sub(" ", left)
    return left


def what_to_see(question: str) -> str:
    """'Show me photos of a pool with a timber deck' -> 'a pool with a timber deck'."""
    left = re.sub(r"\s+", " ", re.sub(r"[?!.,]", " ", _without_kind(question))).strip()
    left = re.sub(r"^(?:(?:please|show|give|find|send|get|share|me|us|can|could|you|the|some|any|all|our|of|from|i|we|want|need|to|see|do|have)\s+)+", "", left, flags=re.I)
    left = re.sub(r"\s+(?:dikhao|dikhaiye|dikha do|bhejo|chahiye|dijiye|do|dikhana|ki|ka|ke)$", "", left, flags=re.I)
    return left or question


def telling(question: str) -> list[str]:
    """Words that may be the name of a project or a folder."""
    return list(dict.fromkeys(word.casefold() for word in TELLING.findall(ASKING.sub(" ", _without_kind(question)))))[:12]


class PictureFinder:
    def __init__(self, con: psycopg.Connection, store: IndexStore, eyes: Eyes) -> None:
        self.con, self.store, self.eyes = con, store, eyes

    def find(self, readers: Sequence[Person], question: str, how_many: int = 8, *, files: Sequence[str] = ()) -> list[Picture]:
        """Pictures out of folders that the question names come first, then those that look most like it. Only what every reader may see.
        files: fingerprints of files that were found by the words in them; their pictures come before all others."""
        if not readers:
            raise ValueError("who is asking?")
        looks = self.eyes.words([what_to_see(question)])[0].tolist()
        words = telling(question)
        named = [row[0] for row in self.con.execute("SELECT id FROM pictures_named(%s, %s)", (readers[0].seal, words))] if words else []
        kinds = kinds_wanted(question) or ("picture",)
        by_words = self._of_files(readers, files)
        front = self._near(readers, looks, kinds, named) if named else []
        ids = list(dict.fromkeys([*by_words, *front[:max(how_many - 2, 1) * 3], *self._near(readers, looks, kinds, None)]))
        opened = self._open(readers, ids)
        inside, seen, first, rest, best = set(named), set(), [], [], []
        for one in (opened[i] for i in ids if i in opened):
            if one.hash not in seen:
                seen.add(one.hash)
                (best if one.id in by_words else first if one.id in inside else rest).append(one)
        return [*best, *first[:max(how_many - 2, 1)], *rest, *first[max(how_many - 2, 1):]][:how_many]

    def _near(self, readers: Sequence[Person], looks: list[float], kinds: Sequence[str], only: Sequence[int] | None) -> list[int]:
        must: list[m.Condition] = [m.FieldCondition(key="who", match=m.MatchAny(any=list(reader.names))) for reader in readers]
        must.append(m.FieldCondition(key="kind", match=m.MatchAny(any=list(kinds))))
        if only is not None:
            must.append(m.HasIdCondition(has_id=list(only)))
        found = self.store.client.query_points(self.store.collection, query=looks, using=LOOKS, query_filter=m.Filter(must=must), limit=POOL, with_payload=False).points
        return [int(point.id) for point in found]

    def _of_files(self, readers: Sequence[Person], files: Sequence[str]) -> list[int]:
        """In the order of the files."""
        if not files:
            return []
        rows = self.con.execute("SELECT hash, min(id) FROM pictures_of(%s, %s) GROUP BY hash", (readers[0].seal, list(files))).fetchall()
        held = dict(rows)
        return [held[file] for file in dict.fromkeys(files) if file in held]

    def _open(self, readers: Sequence[Person], ids: Sequence[int]) -> dict[int, Picture]:
        rows: list[tuple] = []
        for reader in readers:  # each pass opens what is left, so only what all may see survives
            rows = self.con.execute("SELECT id, hash, place, name, taken, changed, wide, high FROM open_pictures(%s, %s)", (reader.seal, list(ids))).fetchall()
            ids = [row[0] for row in rows]
        folders = shut_for_any(reader.shut for reader in readers)
        return {row[0]: Picture(*row) for row in rows if not is_shut(row[2], folders)}

    def small(self, readers: Sequence[Person], one: int) -> bytes | None:
        if one not in self._open(readers, [one]):
            return None
        data = None
        for reader in readers:
            data = self.con.execute("SELECT small_picture(%s, %s)", (reader.seal, one)).fetchone()[0]
            if data is None:
                return None
        return bytes(data)

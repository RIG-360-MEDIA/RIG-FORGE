"""The other half for drawings, 3D models, design files and videos: their words take the place of the bare name, their small picture waits to be looked at.

python -m forge_memory.office.insides <firm database> --packets folder --rules rules.json --list files.jsonl --common common.json
Run names.py first. The same checks as for documents and photos: our own rules are looked up now, identity papers and closed folders stay out. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import gzip
import json
import re
import sys
import time
from collections import Counter
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, replace
from pathlib import Path

import psycopg

from ..config import Settings, kind_of
from ..db import login
from . import identity
from .batch import HASH, READY, BadLine, Line, _json, _need
from .insides_there import INSIDE_READER, KINDS
from .listing import BadList, entry_of, read_list, rights_of
from .load import _put_away
from .names import PROGRAM, SAID, day, size
from .pictures import MOST_LINE, Small, _whole
from .pictures import save as keep
from .read_there import table_of
from .readers import Page, Read
from .rules import Rights, Rules, RulesError
from .save import Saver

MOST_LETTERS, CARD = 9_000, 2_200  # letters of one file, and of one of its entries
ENOUGH, OFTEN = 40, {"drawing": 0.4, "model": 0.25}  # a text in more than this share of the files comes from the program, not from the project
ROOMS = re.compile(r"floor|plan|room|toilet|kitchen|stair|lift|basement|terrace|parking|lobby|elevation|section|stilt|balcony|bath", re.I)

HALF = re.compile("[\ud800-\udfff\\x00]")  # half a letter, or none: no database takes it


@dataclass(frozen=True)
class Inside:
    line: Line
    words: tuple[str, ...]
    facts: tuple[str, ...]
    picture: Small | None


def lines(file: Path) -> Iterator[Inside | BadLine]:
    count = 0
    try:
        with gzip.open(file, "rb") as handle:
            if _json(handle.readline(MOST_LINE)).get("reader") != list(INSIDE_READER):
                raise BadLine("not a packet of insides")
            while raw := handle.readline(MOST_LINE):
                if not raw.endswith(b"\n"):
                    raise BadLine("a line that does not end")
                if raw.startswith(b'{"end"'):
                    if _json(raw).get("end") != count or handle.read(1):
                        raise BadLine("the packet does not hold what it says")
                    return
                count += 1
                try:
                    yield check(_json(raw))
                except BadLine as problem:
                    yield problem
    except (OSError, EOFError, gzip.zlib.error):
        raise BadLine("the packet is broken") from None
    raise BadLine("the packet is cut off")


def check(data: Mapping) -> Inside:
    _need(set(data) == {"entry", "others", "who", "hash", "at", "inside"}, "wrong fields")
    try:
        entry = entry_of(data["entry"])
        others = tuple((place.server, place.path) for place in (entry_of([*other, 0, 0]) for other in data["others"]))
        _need(entry.kind in (*KINDS, "sound") and all(isinstance(name, str) for name in data["who"]), "a place that can not be")
        _need(isinstance(data["hash"], str) and bool(HASH.match(data["hash"])) and type(data["at"]) is int, "no fingerprint")
        who, got = tuple(sorted(set(data["who"]))), data["inside"]
        line = Line(entry, others, who, data["hash"], data["at"], Read("name_only", (Page(1, "skipped"),)))
        if set(got) == {"problem"}:
            return Inside(line, (), (), None)
        _need(set(got) == {"small", "words", "facts"}, "an inside of the wrong shape")
        for texts in (got["words"], got["facts"]):
            _need(isinstance(texts, list) and all(isinstance(text, str) and len(text) <= 2000 for text in texts), "words of the wrong shape")
            _need(not any(HALF.search(text) for text in texts), "words that can not be written down")
        small, picture = got["small"], None
        if small:
            _need(all(type(small[side]) is int and 0 < small[side] < 1_000_000 for side in ("wide", "high")), "a picture of the wrong shape")
            picture = Small(entry, others, who, data["hash"], _whole(base64.b64decode(small["small"], validate=True)), small["wide"], small["high"], None)
        return Inside(line, tuple(got["words"]), tuple(got["facts"]), picture)
    except (ValueError, TypeError, KeyError, OverflowError, AttributeError, binascii.Error) as problem:
        raise problem if isinstance(problem, BadLine) else BadLine("an inside of the wrong shape") from None


class Common:
    """How many files hold each text. It is kept between runs, so that the first packets are the only ones that know little."""

    def __init__(self, file: Path) -> None:
        self.file = file
        self.held: dict[str, dict] = json.loads(file.read_text("utf8")) if file.exists() else {}

    def learn(self, found: Inside) -> None:
        kind = self.held.setdefault(found.line.entry.kind, {"files": 0, "words": {}})
        kind["files"] += 1
        for word in {word.casefold() for word in found.words}:
            kind["words"][word] = kind["words"].get(word, 0) + 1

    def keep(self) -> None:
        part = self.file.with_suffix(".part")
        part.write_text(json.dumps(self.held, ensure_ascii=False), "utf8")
        part.replace(self.file)

    def own(self, kind: str, words: tuple[str, ...]) -> list[str]:
        """The texts that belong to this file and not to the program or its template."""
        held = self.held.get(kind)
        if not held or held["files"] < ENOUGH or kind not in OFTEN:
            return list(words)
        most = held["files"] * OFTEN[kind]
        return [word for word in words if ROOMS.search(word) or held["words"].get(word.casefold(), 0) <= most]


def told(found: Inside, words: list[str]) -> list[str]:
    """The entries of the file. Each begins with what it is and where it lies, so that each can be read alone."""
    entry = found.line.entry
    program = PROGRAM.get(entry.ending)
    name = [f"{SAID[entry.kind]}{f' ({program})' if program else ''}: {entry.name}", f"Folder: {' / '.join(entry.folders) or 'top'}"]
    first = [*name, f"Last changed: {day(entry.modified)}. Size: {size(entry.size)}.", *found.facts]
    if not words:
        first.append("Four moments of it can be found as a picture; what is said in it has not been read." if entry.kind == "video" else "No words were found inside it.")
        return ["\n".join(first)]
    what = "What is said in it, written down by a machine:" if entry.kind in ("sound", "video") else "Words in it (rooms, notes, layers, blocks, materials; lines and sizes were not measured):"
    cards, now, room = [], "\n".join([*first, what]), MOST_LETTERS
    for word in words:
        room -= len(word) + 2
        if room < 0:
            break
        if len(now) + len(word) > CARD:
            cards.append(now)
            now = "\n".join([*name, "More words in it:"])
        now += f"\n{word}" if now.endswith(":") else f"; {word}"
    return [*cards, now]


def save(saver: Saver, found: Inside, common: Common) -> tuple[str, str]:
    """(what became of the words, what became of the picture)"""
    entry = found.line.entry
    if identity.look(["\n".join((*found.facts, *found.words))])[0]:  # its name may stay findable, what stands in it may not
        return "identity paper", "no picture"
    words = common.own(entry.kind, found.words)
    result = "nothing inside"
    if words or found.facts or found.picture:
        result = saver.save(replace(found.line, read=Read("partly", (Page(1, "skipped"),), (), ("only the words inside",))), told(found, words))
    if found.picture is None or result in ("closed folder", "identity paper", "no longer in the list", "older than what we have"):
        return result, "no picture"
    return result, keep(saver.loader, found.picture, saver.rules, saver.listed)


def load(saver: Saver, folder: Path, common: Common, tell=print) -> Counter:
    counts, start, files = Counter(), time.monotonic(), sorted(folder.glob(READY))
    for file in files:  # first what is common to all, then what is special in each
        try:
            for found in lines(file):
                if isinstance(found, Inside) and found.words:
                    common.learn(found)
        except BadLine:
            continue
    common.keep()
    for n, file in enumerate(files, 1):
        whole = True
        try:
            for found in lines(file):
                if isinstance(found, BadLine):
                    counts["?", f"REFUSED: {found}"] += 1
                    continue
                kind = found.line.entry.kind
                try:
                    words, picture = save(saver, found, common)
                except psycopg.OperationalError:
                    raise
                except psycopg.Error as problem:  # one file must not stop the others
                    counts[kind, f"failed: {type(problem).__name__}"] += 1
                    whole = False
                    continue
                counts[kind, f"words {words}"] += 1
                counts[kind, f"picture {picture}"] += 1
        except BadLine as problem:
            counts["?", f"REFUSED: {problem}"] += 1
            whole = False
        if whole:
            _put_away(file)
        tell(f"packet {n} of {len(files)}: {time.monotonic() - start:.0f}s")
    return counts


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="insides", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--packets", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--list", type=Path, required=True)
    parser.add_argument("--common", type=Path, required=True)
    args = parser.parse_args(words)
    try:
        if kind_of(args.database) != "firm":
            raise RulesError("office files go into a firm's own database, never into the library")
        rules, (entries, _) = Rules.read(args.rules), read_list(args.list)
        rights: Rights = rights_of(entries, rules)
        listed = frozenset(entry.place for entry in entries)
        settings = Settings.from_env()
        with login(settings, args.database, "loader", autocommit=True) as loader, login(settings, args.database, "worker", autocommit=True) as worker:
            counts = load(Saver(loader, worker, rights, listed), args.packets, Common(args.common), lambda line: print(line, flush=True))
    except (RulesError, BadList, ValueError) as problem:
        print(f"NOTHING LOADED: {problem}")
        return 2
    print(table_of(counts, "result") if counts else "no packets")
    bad = sum(n for (_, what), n in counts.items() if what.startswith(("REFUSED", "failed")))
    print(f"DONE {sum(n for (_, what), n in counts.items() if what.startswith('words'))}, {bad} with a problem")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

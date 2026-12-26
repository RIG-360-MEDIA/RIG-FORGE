"""The other half for pictures: check the packets of small copies again and keep them, tied to the entry of their folder.

python -m forge_memory.office.pictures <firm database> --packets folder --rules rules.json --list files.jsonl
Run names.py first: a picture without an entry of its folder is not taken. Nothing is shown to anyone before see.py has looked at it. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import gzip
import io
import json
import sys
import time
from collections import Counter
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path

import psycopg

from ..config import Settings, kind_of
from ..db import login
from . import identity
from .batch import HASH, READY, BadLine, _json, _need
from .listing import PICTURES, BadList, Entry, entry_of, read_list, rights_of
from .load import _put_away
from .pictures_there import PICTURE_READER, SIDE
from .read_there import table_of
from .rules import Rights, Rules, RulesError, strictest

MOST_LINE, MOST_SMALL = 2_000_000, 1_000_000


@dataclass(frozen=True)
class Small:
    entry: Entry
    others: tuple[tuple[str, str], ...]
    who: tuple[str, ...]
    hash: str
    small: bytes | None
    wide: int = 0
    high: int = 0
    taken: date | None = None

    @property
    def folder(self) -> str:
        """The place of the entry that decides who may see it: that of its folder, or the drawing or film it came out of."""
        return folder_of(self.entry.server, self.entry.path) if self.entry.kind == "picture" else self.entry.place


def folder_of(server: str, path: str) -> str:
    return f"{server}{path.rsplit('/', 1)[0]}/{PICTURES}"


def lines(file: Path) -> Iterator[Small | BadLine]:
    count = 0
    try:
        with gzip.open(file, "rb") as handle:
            head = _json(handle.readline(MOST_LINE))
            if head.get("reader") != list(PICTURE_READER):
                raise BadLine("not a packet of pictures")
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


def check(data: Mapping) -> Small:
    _need(set(data) == {"entry", "others", "who", "hash", "at", "picture"}, "wrong fields")
    try:
        entry = entry_of(data["entry"])
        others = tuple((place.server, place.path) for place in (entry_of([*other, 0, 0]) for other in data["others"]))
        _need(entry.kind == "picture" and entry.name != PICTURES and entry.path.count("/") > 1 and all(isinstance(name, str) for name in data["who"]), "a place that can not be")
        _need(isinstance(data["hash"], str) and bool(HASH.match(data["hash"])), "no fingerprint")
        who, got = tuple(sorted(set(data["who"]))), data["picture"]
        if set(got) == {"problem"}:
            return Small(entry, others, who, data["hash"], None)
        _need(set(got) == {"small", "wide", "high", "taken"} and all(type(got[side]) is int and 0 < got[side] < 1_000_000 for side in ("wide", "high")), "a picture of the wrong shape")
        small = base64.b64decode(got["small"], validate=True)
        return Small(entry, others, who, data["hash"], _whole(small), got["wide"], got["high"], date.fromisoformat(got["taken"]) if got["taken"] else None)
    except (ValueError, TypeError, OverflowError, AttributeError, binascii.Error) as problem:
        raise problem if isinstance(problem, BadLine) else BadLine("a picture of the wrong shape") from None


def _whole(small: bytes) -> bytes:
    """It will be sent to browsers, so it must be a small JPEG and nothing else."""
    from PIL import Image

    try:
        with Image.open(io.BytesIO(small), formats=("JPEG",)) as picture:
            _need(len(small) <= MOST_SMALL and picture.format == "JPEG" and max(picture.size) <= SIDE, "not a small picture")
            picture.load()
    except BadLine:
        raise
    except Exception:  # noqa: BLE001  a broken picture breaks in many ways
        raise BadLine("not a small picture") from None
    return small


def allowed(rights: Rights, server: str, path: str, who: tuple[str, ...] | None = None) -> bool:
    """Our own rules, looked up now: the picture must have just the rights of its folder's entry, and the packet must not know better."""
    ours = rights.who(server, path)
    if Entry(server, path, 1, 0).kind != "picture":  # the picture inside a drawing or a film hangs on the entry of that file itself
        return bool(ours) and (who is None or strictest((ours, who)) == ours)
    folder = rights.rules.who(server, f"{path.rsplit('/', 1)[0]}/{PICTURES}")
    return bool(ours) and ours == folder and (who is None or strictest((ours, who)) == ours)


def save(con: psycopg.Connection, line: Small, rights: Rights, listed: frozenset[str]) -> str:
    entry = line.entry
    if line.small is None:
        return "not opened"
    if entry.place not in listed:
        return "no longer in the list"
    if any(identity.by_name(path) for _, path in ((entry.server, entry.path), *line.others)):
        return "identity paper"
    if not allowed(rights, entry.server, entry.path, line.who):
        return "other rights than its folder"
    if not con.execute("SELECT 1 FROM item_place WHERE source_key = %s AND gone_at IS NULL", (line.folder,)).fetchone():
        return "no entry of its folder"
    changed = datetime.fromtimestamp(entry.modified, timezone.utc).date()
    kept = con.execute("SELECT keep_picture(%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                       (entry.place, line.folder, line.hash, entry.name, line.taken, changed, line.wide, line.high, line.small)).fetchone()[0]
    return "kept" if kept else "had it already"


def sweep(con: psycopg.Connection, rights: Rights, listed: frozenset[str], *, many_gone_is_right: bool = False) -> int:
    """Take out what left the drive or has other rights now. A list that would take out a large part is more likely broken."""
    rows = con.execute("SELECT id, place FROM picture").fetchall()
    gone = [number for number, place in rows if place not in listed or not allowed(rights, *_apart(place))]
    if len(gone) > 200 and len(gone) > len(rows) // 5 and not many_gone_is_right:
        raise BadList(f"{len(gone)} of {len(rows)} pictures would go: is the list whole? If yes, say --many-gone-is-right")
    return con.execute("SELECT pictures_out(%s)", (gone,)).fetchone()[0] if gone else 0


def _apart(place: str) -> tuple[str, str]:
    server, _, path = place.partition("/")
    return server, f"/{path}"


def load(con: psycopg.Connection, folder: Path, rights: Rights, listed: frozenset[str], tell=print) -> Counter:
    counts, start, files = Counter(), time.monotonic(), sorted(folder.glob(READY))
    for n, file in enumerate(files, 1):
        whole = True
        try:
            for line in lines(file):
                counts["picture", f"REFUSED: {line}" if isinstance(line, BadLine) else save(con, line, rights, listed)] += 1
        except BadLine as problem:
            counts["picture", f"REFUSED: {problem}"] += 1
            whole = False
        if whole:
            _put_away(file)
        if n % 20 == 0 or n == len(files):
            tell(f"packet {n} of {len(files)}: {sum(counts.values())} pictures, {time.monotonic() - start:.0f}s")
    return counts


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pictures", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--packets", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--list", type=Path, required=True)
    parser.add_argument("--many-gone-is-right", action="store_true")
    args = parser.parse_args(words)
    try:
        if kind_of(args.database) != "firm":
            raise RulesError("pictures go into a firm's own database, never into the library")
        rules, (entries, _) = Rules.read(args.rules), read_list(args.list)
        rights, listed = rights_of(entries, rules), frozenset(entry.place for entry in entries)
        with login(Settings.from_env(), args.database, "loader", autocommit=True) as con:
            print("taken out:", sweep(con, rights, listed, many_gone_is_right=args.many_gone_is_right), flush=True)
            counts = load(con, args.packets, rights, listed, lambda line: print(line, flush=True))
    except (RulesError, BadList, ValueError) as problem:
        print(f"NOTHING LOADED: {problem}")
        return 2
    print(table_of(counts, "result") if counts else "no packets")
    bad = sum(n for (_, what), n in counts.items() if what.startswith("REFUSED"))
    print(f"DONE {sum(counts.values())}, {bad} with a problem")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

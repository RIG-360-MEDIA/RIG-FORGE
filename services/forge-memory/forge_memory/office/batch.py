"""The packets that travel from the drive to the database: one JSON line per file, about 500 files each. Nothing in them is believed unchecked."""

from __future__ import annotations

import gzip
import json
import os
import re
import time
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path

from .listing import ALL_KINDS, Entry, Job, entry_of
from .readers import PAGE_KINDS, STATES, Page, Read, Table, from_plain, to_plain
from .rules import NAME
from .words import tidy

FORM, READER, READER_VERSION = 1, "office-fast", "1"
HASH = re.compile(r"^[0-9a-f]{64}$")
MOST_LINE, MOST_PAGES, MOST_PAGE, MOST_TABLES = 64_000_000, 20_000, 400_000, 5000
FILES, LETTERS, MINUTES = 500, 60_000_000, 10  # a packet is closed at the first of these
READY = "batch-*.jsonl.gz"
OPENED_KINDS = ("archive", "mail", "map")  # opened by archives.py; old office papers are among ALL_KINDS already


class BadLine(ValueError):
    """A line that is not what the reading half writes. The reason never holds words of the line."""


@dataclass(frozen=True)
class Line:
    entry: Entry
    others: tuple[tuple[str, str], ...]
    who: tuple[str, ...]
    hash: str
    at: int  # when the reading half saw the file in this state
    read: Read | None  # None: the words were sent before, only names or places are new

    @property
    def places(self) -> tuple[tuple[str, str], ...]:
        return ((self.entry.server, self.entry.path), *self.others)


def write_line(job: Job, file_hash: str, read: Read | None) -> str:
    return json.dumps({"entry": list(job.entry.key), "others": [[other.server, other.path] for other in job.others], "who": list(job.who),
                       "hash": file_hash, "at": int(time.time()), "read": to_plain(read) if read else None})


class Writer:
    """Packets are readable by their owner only, and get their real name when they are complete."""

    def __init__(self, folder: Path, mark: str, reader: tuple[str, str] = (READER, READER_VERSION)) -> None:
        self.folder, self.mark, self.reader, self.count, self._file, self._part = folder, mark, reader, 0, None, None
        folder.mkdir(parents=True, exist_ok=True)
        os.chmod(folder, 0o700)
        for left in folder.glob("batch-*.part"):  # of a run that was cut off; its files are read again
            left.unlink()
        self._reset()

    def _reset(self) -> None:
        self.files, self.letters, self.since = 0, 0, time.monotonic()

    def add(self, line: str) -> bool:
        """True when this line closed a packet."""
        if self._file is None:
            self.count += 1
            self._part = self.folder / f"batch-{time.time_ns():020d}-{self.count:05d}.part"
            self._file = _gzip(self._part)
            self._reset()
            self._file.write((json.dumps({"form": FORM, "reader": list(self.reader), "rules": self.mark}) + "\n").encode())
        self._file.write(line.encode() + b"\n")
        self.files, self.letters = self.files + 1, self.letters + len(line)
        if self.files >= FILES or self.letters >= LETTERS or time.monotonic() - self.since > 60 * MINUTES:
            self.close()
            return True
        return False

    def close(self) -> None:
        if self._file is None:
            return
        self._file.write(json.dumps({"end": self.files}).encode() + b"\n")
        self._file.close()
        self._file = None
        self._part.rename(self._part.with_name(self._part.stem + ".jsonl.gz"))


def _gzip(file: Path) -> gzip.GzipFile:
    handle = os.open(file, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_BINARY", 0), 0o600)
    return gzip.GzipFile(filename="", mode="wb", compresslevel=5, fileobj=os.fdopen(handle, "wb"))


def lines(file: Path) -> Iterator[Line | BadLine]:
    """Good lines and the reasons of bad ones. A packet that is cut off or not ours stops with BadLine."""
    count = 0
    try:
        with gzip.open(file, "rb") as handle:
            head = _json(handle.readline(MOST_LINE))
            if head.get("form") != FORM or head.get("reader") != [READER, READER_VERSION]:
                raise BadLine("not a packet of this reader")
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


def rules_mark(file: Path) -> str:
    with gzip.open(file, "rb") as handle:
        return str(_json(handle.readline(MOST_LINE)).get("rules", ""))


def _json(raw: bytes) -> dict:
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError):
        raise BadLine("a line that is no JSON") from None
    if not isinstance(data, dict):
        raise BadLine("a line of the wrong shape")
    return data


def _need(good: bool, what: str) -> None:
    if not good:
        raise BadLine(what)


def check(data: Mapping) -> Line:
    _need(set(data) == {"entry", "others", "who", "hash", "at", "read"}, "wrong fields")
    try:
        entry = entry_of(data["entry"])
        others = tuple((place.server, place.path) for place in (entry_of([*other, 0, 0]) for other in data["others"]))
    except (ValueError, TypeError, OverflowError):
        raise BadLine("a place that can not be") from None
    _need(entry.kind in (*ALL_KINDS, *OPENED_KINDS) and len(others) <= 5000, "a place that can not be")
    who, file_hash, at = data["who"], data["hash"], data["at"]
    _need(isinstance(who, list) and 0 < len(who) <= 200 and all(isinstance(name, str) and NAME.match(name) for name in who), "names that can not be")
    _need(isinstance(file_hash, str) and bool(HASH.match(file_hash)), "no fingerprint")
    _need(isinstance(at, int) and not isinstance(at, bool) and 1_600_000_000 < at < time.time() + 86_400, "a time that can not be")
    return Line(entry, others, tuple(sorted(set(who))), file_hash, at, None if data["read"] is None else _read(data["read"]))


def _read(data: object) -> Read:
    try:
        read = from_plain(data)
    except (KeyError, TypeError, ValueError):
        raise BadLine("a reading of the wrong shape") from None
    _need(read.state in STATES and len(read.pages) <= MOST_PAGES and len(read.tables) <= MOST_TABLES, "a reading of the wrong shape")
    _need(all(isinstance(problem, str) and len(problem) < 200 for problem in read.problems), "a reading of the wrong shape")
    pages = tuple(_page(page, n) for n, page in enumerate(read.pages, 1))
    return Read(read.state, pages, tuple(_table(table, pages) for table in read.tables), read.problems)


def _page(page: Page, n: int) -> Page:
    _need(page.n == n and page.kind in PAGE_KINDS and isinstance(page.text, str) and len(page.text) <= MOST_PAGE, "a page of the wrong shape")
    _need(page.sheet is None or (isinstance(page.sheet, str) and len(page.sheet) < 200), "a page of the wrong shape")
    return Page(n, page.kind, tidy(page.text), page.sheet and tidy(page.sheet))


def _table(table: Table, pages: tuple[Page, ...]) -> Table:
    good = all(type(number) is int for number in (table.page, table.after)) and 0 < table.page <= len(pages) and table.after >= 0
    _need(good and isinstance(table.title, str) and len(table.title) < 2000, "a table of the wrong shape")
    _need(all(isinstance(cell, str) and len(cell) <= MOST_PAGE for row in (table.header, *table.rows) for cell in row), "a table of the wrong shape")
    _need(not table.numbers or (len(table.numbers) == len(table.rows) and all(type(n) is int for n in table.numbers)), "a table of the wrong shape")
    rows = tuple(tuple(tidy(cell) for cell in row) for row in table.rows)
    return Table(table.page, table.after, tidy(table.title), tuple(tidy(cell) for cell in table.header), rows, table.numbers)

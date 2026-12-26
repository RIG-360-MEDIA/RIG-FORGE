"""One file to pages with their text and to tables. Fast readers only: what has no typed text is marked, so that a later pass can find it."""

from __future__ import annotations

import io
import time
import zipfile
from dataclasses import dataclass, field

from .limits import Limits

# typed | fixed (typed in an old Hindi font, turned into real letters) | layer (words another program put over a scan) |
# picture (not read yet; words that stand beside the picture are kept) | skipped (over a limit) | empty
PAGE_KINDS = ("typed", "fixed", "layer", "picture", "skipped", "empty")
# ok | partly (some pages wait) | name_only (a kind we do not open) | locked | damaged | too_big | too_slow
STATES = ("ok", "partly", "name_only", "locked", "damaged", "too_big", "too_slow")
OLD_OFFICE, ZIP = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", b"PK\x03\x04"


@dataclass(frozen=True)
class Page:
    n: int
    kind: str
    text: str = ""
    sheet: str | None = None


@dataclass(frozen=True)
class Table:
    page: int
    after: int  # how many letters of the page's text stand before it
    title: str
    header: tuple[str, ...]
    rows: tuple[tuple[str, ...], ...]
    numbers: tuple[int, ...] = ()  # row numbers in the sheet, to say where a value stands


@dataclass(frozen=True)
class Read:
    state: str
    pages: tuple[Page, ...] = ()
    tables: tuple[Table, ...] = ()
    problems: tuple[str, ...] = ()


class Unreadable(RuntimeError):
    """This file is not read; state and reason go with it."""

    def __init__(self, state: str, why: str) -> None:
        super().__init__(why)
        self.state = state


@dataclass
class Budget:
    """What is left for this file. Readers ask it often, so a slow file keeps the pages it already has."""

    limits: Limits
    until: float
    chars: int = 0
    problems: list[str] = field(default_factory=list)

    @staticmethod
    def of(limits: Limits) -> Budget:
        return Budget(limits, time.monotonic() + limits.seconds)

    def spent(self) -> bool:
        if time.monotonic() > self.until:
            self.note("the time for this file ran out")
            return True
        if self.chars > self.limits.file_chars:
            self.note("only the first part of a very long file was kept")
            return True
        return False

    def take(self, text: str) -> str:
        if len(text) > self.limits.page_chars:
            self.note("a very long page was cut short")
            text = text[: self.limits.page_chars]
        self.chars += len(text)
        return text

    def note(self, problem: str) -> None:
        if problem not in self.problems:
            self.problems.append(problem)


def open_zip(data: bytes, limits: Limits) -> None:
    """A small file may unpack to a huge one. The sizes in the list are binding: Python never unpacks more than they say."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as box:
            parts = box.infolist()
    except (zipfile.BadZipFile, ValueError, NotImplementedError, EOFError, OSError):
        raise Unreadable("damaged", "the file is broken") from None
    if len(parts) > limits.parts or sum(part.file_size for part in parts) > limits.unpacked:
        raise Unreadable("too_big", "the file unpacks to too much")
    if any(part.flag_bits & 1 for part in parts):
        raise Unreadable("locked", "the file has a password")


def read_file(kind: str, data: bytes, limits: Limits) -> Read:
    """Never raises for a bad file: the reason is part of the answer. The reason never holds words of the file."""
    try:
        return _read(kind, data, limits)
    except Unreadable as problem:
        return Read(problem.state, problems=(str(problem),))
    except MemoryError:
        raise
    except RecursionError:
        return Read("too_big", problems=("the file is nested too deeply",))
    except Exception as problem:  # a library that stumbles over a broken file: only the kind of the problem is told
        return Read("damaged", problems=(f"the file could not be read ({type(problem).__name__})",))


def _read(kind: str, data: bytes, limits: Limits) -> Read:
    budget = Budget.of(limits)
    if kind == "pdf":
        from .read_pdf import read_pdf

        return read_pdf(data, budget)
    if kind == "text":
        from .read_other import read_text

        return read_text(data, budget)
    if kind == "old" or kind not in ("word", "excel", "slides"):
        return Read("name_only", problems=("an old kind of file, known by its name only",))
    if data.startswith(OLD_OFFICE):
        raise Unreadable("locked", "the file has a password or is of an old kind")
    if not data.startswith(ZIP):
        raise Unreadable("damaged", "the file is not what its name says")
    open_zip(data, limits)
    if kind == "word":
        from .read_word import read_word

        return read_word(data, budget)
    if kind == "excel":
        from .read_sheets import read_sheets

        return read_sheets(data, budget)
    from .read_other import read_slides

    return read_slides(data, budget)


def finish(pages: list[Page], tables: list[Table], budget: Budget) -> Read:
    waiting = any(page.kind in ("picture", "skipped") for page in pages)
    return Read("partly" if waiting or budget.problems else "ok", tuple(pages), tuple(tables), tuple(budget.problems))


def to_plain(read: Read) -> dict:
    """Plain lists and words. The answer of the child is never unpickled: a file that takes over the reader gains nothing."""
    return {"state": read.state, "problems": list(read.problems),
            "pages": [[p.n, p.kind, p.text, p.sheet] for p in read.pages],
            "tables": [[t.page, t.after, t.title, list(t.header), [list(row) for row in t.rows], list(t.numbers)] for t in read.tables]}


def from_plain(data: dict) -> Read:
    return Read(data["state"], tuple(Page(*page) for page in data["pages"]),
                tuple(Table(page, after, title, tuple(header), tuple(tuple(row) for row in rows), tuple(numbers))
                      for page, after, title, header, rows, numbers in data["tables"]), tuple(data["problems"]))

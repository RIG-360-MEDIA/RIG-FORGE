"""The list of the drive: what each file is, which ones are not documents of the office, which are copies, and what is read first."""

from __future__ import annotations

import json
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from .identity import by_name
from .rules import Rights, Rules, strictest

KINDS = {
    "pdf": "pdf",
    "docx": "word", "docm": "word", "dotx": "word",
    "xlsx": "excel", "xlsm": "excel", "xltx": "excel",
    "pptx": "slides", "pptm": "slides",
    "txt": "text", "md": "text", "csv": "text",
    "doc": "old", "dot": "old", "rtf": "old", "xls": "old", "ppt": "old", "pps": "old", "ppsx": "old",
}
ALL_KINDS = ("pdf", "word", "excel", "slides", "text", "old")  # old: known by its name only
# Not opened yet: known by name, folder and day (names.py). Pictures are too many for one entry each, so their folder gets one.
BY_NAME = {
    "drawing": ("dwg", "dxf", "dwf", "dwfx", "dgn"),
    "model": ("rvt", "ifc", "skp", "3dm", "max", "pln", "blend", "nwd", "nwc", "nwf"),
    "picture": ("jpg", "jpeg", "jfif", "png", "nef", "heic", "tif", "tiff", "webp", "bmp"),
    "video": ("mp4", "mov", "avi", "mkv", "wmv", "m4v", "3gp", "mts"),
    "sound": ("mp3", "wav", "m4a", "aac", "ogg", "opus", "amr"),
    "design": ("psd", "ai", "cdr", "indd", "eps"),
    "map": ("kml", "kmz", "shp", "gpx"),
    "archive": ("zip", "rar", "7z"),
    "mail": ("msg", "eml"),
}
PICTURES = "Pictures in this folder"  # the name we give the entry of a folder; no file of the drive is called so without an ending
OTHERS = "Other files in this folder"  # one entry for the files of kinds we neither read nor tell one by one
KINDS.update({ending: kind for kind, endings in BY_NAME.items() for ending in endings})

# Folders that come with programs, or that a computer makes for itself. One line per reason; the whole folder name must fit.
SOFTWARE = re.compile("^(" + "|".join((
    r"softwares?|drivers?|.*\bdriver\b.*|setups?|installers?|_?getintopc.*",  # programs copied to the drive
    r"program files.*|programdata|windows|system32|appdata|x64|x86",  # whole program folders
    r"libraries",  # catalogues that come with drawing programs
    r"node_modules|site-packages|__pycache__|\.git|\.svn|\.?venv",  # code
    r"\$recycle\.bin|#recycle|@eadir|\.trash.*|\.trashes|\.spotlight.*|__macosx|system volume information|lost\+found",  # bins and hidden folders
)) + ")$", re.I)
NOT_WORK = re.compile(
    r"^(~\$.*|\._.*|(readme|read me|license|licence|eula|.*licenseagreement.*|changelog|version|third.?party.*|.*\.log)(\s*\(\d+\))?\.(txt|rtf|md))$", re.I)
SPARE = re.compile(r"\b(back ?up|old|copy|copies|temp|tmp|archive|duplicate|extra|new folder|desktop|downloads?)\b", re.I)  # a copy here is not the first choice
HUGE = 50_000_000


class BadList(RuntimeError):
    """The list of files can not be used."""


@dataclass(frozen=True, slots=True)
class Entry:
    server: str
    path: str
    size: int
    modified: int  # seconds since 1970

    @property
    def place(self) -> str:
        return self.server + self.path

    @property
    def name(self) -> str:
        return self.path.rsplit("/", 1)[-1]

    @property
    def folders(self) -> list[str]:
        return [part for part in self.path.split("/")[:-1] if part]

    @property
    def ending(self) -> str:
        return self.name.rsplit(".", 1)[-1].lower() if "." in self.name else ""

    @property
    def kind(self) -> str:
        return "picture" if self.name == PICTURES else "list" if self.name == OTHERS else KINDS.get(self.ending, "other")

    @property
    def key(self) -> tuple[str, str, int, int]:
        return self.server, self.path, self.size, self.modified


@dataclass(frozen=True, slots=True)
class Job:
    entry: Entry
    others: tuple[Entry, ...]  # the same file at other places
    who: tuple[str, ...]


def entry_of(row: object) -> Entry:
    """One line of the list. A path with ".." could walk around a folder rule, so it is no path at all."""
    if not isinstance(row, list) or len(row) != 4:
        raise ValueError("not four fields")
    server, path, size, modified = row
    if not (isinstance(server, str) and isinstance(path, str) and isinstance(size, int) and not isinstance(size, bool)) or size < 0:
        raise ValueError("wrong kinds of fields")
    if not server or "/" in server or "\\" in server or not path.startswith("/") or path.endswith("/") or len(path) > 4000:
        raise ValueError("not a server and a full path")
    if any(ord(c) < 32 for c in server + path) or any(part in (".", "..") for part in re.split(r"[\\/]", path)):
        raise ValueError("a path that is not plain")
    return Entry(server, path, size, _seconds(modified))


def _seconds(when: object) -> int:
    if isinstance(when, str) and when:
        day = datetime.fromisoformat(when.replace("Z", "+00:00"))
        when = (day if day.tzinfo else day.replace(tzinfo=timezone.utc)).timestamp()
    if isinstance(when, bool) or not isinstance(when, (int, float)):
        raise ValueError("no date")
    seconds = int(when / 1000 if when > 1e11 else when)
    if not 0 <= seconds < 4_102_444_800:  # up to the year 2100
        raise ValueError("a date that can not be")
    return seconds


def read_list(file: Path) -> tuple[list[Entry], int]:
    """(entries, lines that could not be used). A list with more than a few bad lines is not trusted at all."""
    entries, bad = [], 0
    try:
        with file.open(encoding="utf8") as handle:
            for line in handle:
                if line.strip():
                    try:
                        entries.append(entry_of(json.loads(line)))
                    except (ValueError, OverflowError):
                        bad += 1
    except (OSError, UnicodeDecodeError) as problem:
        raise BadList(f"the list can not be read ({type(problem).__name__})") from None
    if not entries or bad > 20 + len(entries) // 100:
        raise BadList(f"the list is empty or broken: {len(entries)} good lines, {bad} bad ones")
    return entries, bad


def is_software(entry: Entry) -> bool:
    return bool(NOT_WORK.match(entry.name)) or any(SOFTWARE.match(folder.strip()) for folder in entry.folders)


def _groups(entries: Iterable[Entry]) -> Iterator[list[Entry]]:
    """Files with the same name and size are taken for the same file."""
    same: dict[tuple[str, int], list[Entry]] = {}
    for entry in entries:
        same.setdefault((unicodedata.normalize("NFC", entry.name).casefold(), entry.size), []).append(entry)
    yield from same.values()


def _clearest(entry: Entry) -> tuple:
    """The best place is one that does not look like a spare one, then the shortest way to it."""
    spare = sum(bool(SPARE.search(folder.replace("_", " "))) for folder in entry.folders)
    return spare, len(entry.folders), len(entry.path), entry.server, entry.path


def rights_of(entries: Iterable[Entry], rules: Rules) -> Rights:
    """For the loading half: what the rules say about each file once all its copies are looked at, also those in software folders."""
    shared = {}
    for group in _groups(entry for entry in entries if entry.kind != "other" and entry.size):
        if len(group) > 1:
            who = strictest(rules.who(entry.server, entry.path) for entry in group)
            shared.update({(entry.server, entry.path): who for entry in group})
    return Rights(rules, shared)


def plan(entries: Iterable[Entry], rules: Rules, kinds: Sequence[str] = ALL_KINDS) -> tuple[list[Job], Counter]:
    """What to read, in order, and why the rest is left out. Of several copies the strictest folder decides."""
    jobs, counts = [], Counter()
    wanted = []
    for entry in entries:
        if entry.kind not in kinds:
            counts["other", "not a kind of this step"] += 1
        elif entry.size == 0:
            counts[entry.kind, "empty file"] += 1
        else:
            wanted.append(entry)
    for group in _groups(wanted):
        kind, usable = group[0].kind, [entry for entry in group if not is_software(entry)]
        who = strictest(rules.who(entry.server, entry.path) for entry in group)
        if not who:
            counts[kind, "closed folder"] += len(group)
        elif any(by_name(entry.path) for entry in group):
            counts[kind, "identity paper"] += len(group)
        elif not usable:
            counts[kind, "software or library"] += len(group)
        else:
            first, *others = sorted(usable, key=_clearest)
            jobs.append(Job(first, tuple(others), who))
            counts[kind, "copy of another file"] += len(others)
            counts[kind, "software or library"] += len(group) - len(usable)
    jobs.sort(key=lambda job: (job.entry.size > HUGE, -job.entry.modified, job.entry.place))
    return jobs, +counts

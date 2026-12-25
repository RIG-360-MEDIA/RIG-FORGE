"""Files we do not open yet (drawings, models, pictures, video ...): known by their name, their folder and their day, so that they can be found.

python -m forge_memory.office.names <firm database> --rules rules.json --list files.jsonl
Needs only the list of the drive, no file is fetched. The same rules as for documents: closed folders, identity papers and program folders are left out.
Pictures get one entry for each folder. When a file is really read later, its reading takes the place of this one. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from datetime import datetime, timezone
from pathlib import Path

import psycopg

from ..config import Settings, kind_of
from ..db import login
from .batch import Line
from . import identity
from .listing import BY_NAME, OTHERS, PICTURES, BadList, Entry, Job, is_software, plan, read_list, rights_of
from .readers import Page, Read
from .read_there import table_of
from .rules import Rules, RulesError
from .save import Saver, fingerprint

SAID = {"drawing": "Drawing", "model": "Building or 3D model", "video": "Video", "sound": "Sound recording", "design": "Graphic design file", "map": "Map file",
        "archive": "Packed files", "mail": "Mail"}
PROGRAM = {"dwg": "AutoCAD", "dxf": "AutoCAD", "rvt": "Revit", "skp": "SketchUp", "ifc": "IFC", "3dm": "Rhino", "max": "3ds Max", "pln": "Archicad", "nwd": "Navisworks",
           "nwf": "Navisworks", "nwc": "Navisworks", "psd": "Photoshop", "ai": "Illustrator", "cdr": "CorelDRAW", "indd": "InDesign", "kml": "Google Earth", "kmz": "Google Earth"}
# Names that a camera or a phone gives by itself say nothing.
CAMERA = re.compile(r"^(img|dsc|dscn|dji|vid|pxl|mvimg|screenshot|screen shot|whatsapp image|image|photo|picture|untitled|scan|p)?[\s_()\-.\d]*(at|am|pm|wa|edited|copy|[\s_()\-.\d])*$", re.I)
TELLING, LETTERS = 25, 900


def day(seconds: int) -> str:
    return f"{datetime.fromtimestamp(seconds, timezone.utc):%d %B %Y}"


def size(count: int) -> str:
    return f"{count / 1e9:.1f} GB" if count >= 1e9 else f"{count / 1e6:.1f} MB" if count >= 1e5 else f"{max(count // 1000, 1)} KB"


def told(entry: Entry) -> str:
    """What the entry of one file says."""
    program = PROGRAM.get(entry.ending)
    return "\n".join((f"{SAID[entry.kind]}{f' ({program})' if program else ''}: {entry.name}", f"Folder: {' / '.join(entry.folders) or 'top'}",
                      f"Last changed: {day(entry.modified)}. Size: {size(entry.size)}.", "Only the name of this file is known; its content has not been read."))


def told_of_pictures(folder: Sequence[str], pictures: Sequence[Entry]) -> str:
    kinds = Counter(entry.ending for entry in pictures)
    first, last = min(entry.modified for entry in pictures), max(entry.modified for entry in pictures)
    names, letters = [], 0
    for name in dict.fromkeys(entry.name.rsplit(".", 1)[0].strip() for entry in sorted(pictures, key=lambda entry: -entry.modified)):
        if CAMERA.match(name) or len(names) == TELLING or letters + len(name) > LETTERS:
            continue
        names.append(name)
        letters += len(name)
    return "\n".join((f"Pictures (photos, renders or scans): {len(pictures)} in this folder ({', '.join(f'{ending} {n}' for ending, n in kinds.most_common(4))})",
                      f"Folder: {' / '.join(folder)}", f"Last changed: {day(first)}{f' to {day(last)}' if day(first) != day(last) else ''}.",
                      *([f"Names: {'; '.join(names)}"] if names else []), "Only names and days are known; the pictures themselves have not been looked at."))


def told_of_others(folder: Sequence[str], files: Sequence[Entry]) -> str:
    endings = Counter(entry.ending or "no ending" for entry in files)
    names, letters = [], 0
    for name in dict.fromkeys(entry.name for entry in sorted(files, key=lambda entry: -entry.modified)):
        if len(names) == TELLING or letters + len(name) > LETTERS:
            break
        names.append(name)
        letters += len(name)
    return "\n".join((f"Other files: {len(files)} in this folder ({', '.join(f'{ending} {n}' for ending, n in endings.most_common(8))})",
                      f"Folder: {' / '.join(folder) or 'top'}", f"Names: {'; '.join(names)}", "Only their names are known; they have not been opened."))


def _others(entries: Iterable[Entry], rules: Rules) -> tuple[list[tuple[Entry, tuple[str, ...], str]], Counter]:
    """One entry for each folder that holds files of other kinds, from those the readers of the folder may see."""
    held: dict[tuple[str, str], list[Entry]] = {}
    counts: Counter = Counter()
    for entry in entries:
        if entry.kind != "other" or not entry.size or is_software(entry):
            continue
        above = entry.path.rsplit("/", 1)[0]
        who = rules.who(entry.server, f"{above}/{OTHERS}")
        if not above or not who or identity.by_name(entry.path) or rules.who(entry.server, entry.path) != who:
            counts["list", "other file left out"] += 1
        else:
            held.setdefault((entry.server, above), []).append(entry)
            counts["list", "other file told in the entry of its folder"] += 1
    return [(Entry(server, f"{above}/{OTHERS}", sum(e.size for e in files), max(e.modified for e in files)), rules.who(server, f"{above}/{OTHERS}"),
             told_of_others([part for part in above.split("/") if part], files)) for (server, above), files in held.items()], counts


def lines(entries: Sequence[Entry], rules: Rules, now: int) -> tuple[list[tuple[Line, str]], Counter]:
    """(what to save and its words, why the rest is left out)"""
    jobs, counts = plan(entries, rules, tuple(BY_NAME))
    counts.pop(("other", "not a kind of this step"), None)
    ready = [(_line(job.entry, [(other.server, other.path) for other in job.others], job.who, now), told(job.entry)) for job in jobs if job.entry.kind != "picture"]
    folders, others = _folders(jobs, rules)
    counts += others
    lists, more = _others(entries, rules)
    return ready + [(_line(entry, (), who, now), words) for entry, who, words in (*folders, *lists)], counts + more


def _folders(jobs: Iterable[Job], rules: Rules) -> tuple[list[tuple[Entry, tuple[str, ...], str]], Counter]:
    """One entry for each folder, only from pictures that the readers of the folder may see."""
    held: dict[tuple[str, str], list[Entry]] = {}
    counts: Counter = Counter()
    for job in jobs:
        if job.entry.kind != "picture":
            continue
        above = job.entry.path.rsplit("/", 1)[0]
        if not above or job.who != rules.who(job.entry.server, f"{above}/{PICTURES}"):
            counts["picture", "other rights than its folder"] += 1
        else:
            held.setdefault((job.entry.server, above), []).append(job.entry)
            counts["picture", "told in the entry of its folder"] += 1
    return [(Entry(server, f"{above}/{PICTURES}", sum(entry.size for entry in pictures), max(entry.modified for entry in pictures)),
             rules.who(server, f"{above}/{PICTURES}"), told_of_pictures([part for part in above.split("/") if part], pictures))
            for (server, above), pictures in held.items()], counts


def _line(entry: Entry, others: Sequence[tuple[str, str]], who: tuple[str, ...], now: int) -> Line:
    return Line(entry, tuple(others), who, fingerprint(entry), now, Read("name_only", (Page(1, "skipped"),)))


def places_of_folders(entries: Iterable[Entry]) -> Iterator[str]:
    """The places of picture entries that stand for something on the drive: the loader must not think that they are gone."""
    yield from {f"{entry.server}{entry.path.rsplit('/', 1)[0]}/{PICTURES if entry.kind == 'picture' else OTHERS}"
                for entry in entries if entry.kind in ("picture", "other") and entry.size}


def save_names(settings: Settings, database: str, entries: Sequence[Entry], rules: Rules, tell=print) -> Counter:
    listed = frozenset(entry.place for entry in entries) | frozenset(places_of_folders(entries))
    ready, counts = lines(entries, rules, int(time.time()))
    start = time.monotonic()
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        saver = Saver(loader, worker, rights_of(entries, rules), listed)
        for n, (line, words) in enumerate(ready, 1):
            try:
                counts[line.entry.kind, saver.save(line, words)] += 1
            except psycopg.OperationalError:
                raise
            except psycopg.Error as problem:  # one file must not stop the others
                counts[line.entry.kind, f"failed: {type(problem).__name__}"] += 1
            if n % 5000 == 0:
                tell(f"{n} of {len(ready)} entries, {time.monotonic() - start:.0f}s")
    return +counts


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="names", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--list", type=Path, required=True)
    parser.add_argument("--plan", action="store_true", help="only count")
    args = parser.parse_args(words)
    try:
        if kind_of(args.database) != "firm":
            raise RulesError("office files go into a firm's own database, never into the library")
        rules, (entries, _) = Rules.read(args.rules), read_list(args.list)
    except (RulesError, BadList, ValueError) as problem:
        print(f"NOTHING LOADED: {problem}")
        return 2
    if args.plan:
        ready, counts = lines(entries, rules, int(time.time()))
        print(table_of(counts, "why not"))
        print("entries", dict(Counter(line.entry.kind for line, _ in ready)))
        return 0
    counts = save_names(Settings.from_env(), args.database, entries, rules, lambda line: print(line, flush=True))
    print(table_of(counts, "result"))
    bad = sum(n for (_, what), n in counts.items() if what.startswith("failed"))
    print(f"DONE {sum(counts.values())}, {bad} with a problem")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

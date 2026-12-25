"""Every night: a checked backup, then every search copy compared with its database. The result is one small file that says how it went.

    python -m forge_memory.nightly [database ...]      no names: every Forge database on the server

One part that fails never stops the others, and nothing is reported as fine unless it was really looked at."""

from __future__ import annotations

import argparse
import json
import os
from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

from . import backup, offsite
from .config import Settings
from .db import all_databases, login
from .index.compare import Report, compare
from .restore_drill import counts, rows_file

Step = tuple[str, Callable[[], str]]


@dataclass(frozen=True)
class Line:
    part: str
    ok: bool
    words: str


class NotFine(RuntimeError):
    """The part ran, and what it found needs a person or another round."""


def say(report: Report) -> str:
    """Plain words for a clean compare; anything else is raised as not fine."""
    if report.stopped:
        raise NotFine(report.stopped)
    if report.wrong:
        raise NotFine(f"{len(report.wrong)} files differ and were sent back to the worker: "
                      f"{len(report.missing)} missing, {len(report.extra)} extra, {len(report.different)} different")
    if report.waiting:
        raise NotFine(f"{report.waiting} of {report.files} files still wait for the worker")
    return f"{report.files} files and {report.points} passages are the same as in the database"


def compare_live(settings: Settings, database: str) -> str:
    from .index.run import open_store

    with login(settings, database, "worker", autocommit=True) as con:
        live = con.execute("SELECT id, name FROM index_build WHERE live").fetchone()
        if live is None:
            if con.execute("SELECT EXISTS (SELECT 1 FROM index_build)").fetchone()[0]:
                raise NotFine("search copies were made, but none is live")
            return "no search copy was ever made here, so there is nothing to compare"
        return say(compare(con, open_store(con, database, live[1]), live[0]))


def refresh_names(settings: Settings, database: str) -> str:
    """The names that stand in the papers of a place, counted again after new papers came in."""
    with login(settings, database, "worker", autocommit=True) as con:
        if con.execute("SELECT to_regprocedure('count_names()')").fetchone()[0] is None:
            return "a firm's database keeps no list of towns"
        return f"{con.execute('SELECT count_names()').fetchone()[0]} names counted"


def steps(settings: Settings, place: backup.Place, databases: Iterable[str]) -> list[Step]:
    def take() -> str:
        before = {name: counts(settings, name) for name in all_databases(settings)}
        copy = backup.take(settings, place)
        rows_file(place, copy).parent.mkdir(exist_ok=True)
        rows_file(place, copy).write_text(json.dumps(before), encoding="utf8")
        gone = backup.prune(place)
        return f"{copy.name} is whole; {len(gone)} old copies removed"

    databases = list(databases)

    def log() -> str:
        backup.push_log(settings, place)
        return "the newest changes are in the log folder"

    sealed = [("sealed copy", _sealer(place, folder, recipient))] if (folder := os.environ.get("FORGE_OFFSITE_DIR")) and (
        recipient := os.environ.get("FORGE_OFFSITE_RECIPIENT")) else []
    return [("backup", take), ("change log", log), *sealed, *((f"search copy of {name}", lambda name=name: compare_live(settings, name)) for name in databases),
            *((f"names in the papers of {name}", lambda name=name: refresh_names(settings, name)) for name in databases)]


def _sealer(place: backup.Place, folder: str, recipient: str) -> Callable[[], str]:
    """The newest whole copy, locked into one file that another machine can fetch."""
    def seal() -> str:
        newest = max(d for d in place.base.iterdir() if d.is_dir() and not d.name.endswith(".unfinished"))
        done = offsite.seal(place, newest, Path(folder) / f"{newest.name}{offsite.ENDING}", recipient)
        offsite.keep_newest(Path(folder), 2)
        return f"{newest.name} is sealed, {done.bytes} bytes"

    return seal


def run(parts: Sequence[Step]) -> list[Line]:
    lines = []
    for name, work in parts:
        try:
            lines.append(Line(name, True, work()))
        except Exception as problem:  # noqa: BLE001 - one part that fails must not hide the others
            lines.append(Line(name, False, f"{problem}" if isinstance(problem, (NotFine, backup.BackupError)) else f"{type(problem).__name__}: {problem}"[:400]))
    return lines


def write(lines: Sequence[Line], file: Path) -> None:
    """Written beside and then renamed, so a reader never sees half a result."""
    file.parent.mkdir(parents=True, exist_ok=True)
    fresh = file.with_suffix(".new")
    fresh.write_text(json.dumps({"when": datetime.now(timezone.utc).isoformat(timespec="seconds"), "ok": bool(lines) and all(line.ok for line in lines),
                                 "parts": [asdict(line) for line in lines]}, indent=1), encoding="utf-8")
    fresh.replace(file)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("databases", nargs="*")
    args = parser.parse_args()
    settings = Settings.from_env()
    lines = run(steps(settings, backup.Place.from_env(), args.databases or all_databases(settings)))
    write(lines, Path(os.environ["FORGE_WORK_DIR"]) / "nightly.json")
    for line in lines:
        print("ok " if line.ok else "BAD", line.part + ":", line.words, flush=True)
    return 0 if all(line.ok for line in lines) else 1


if __name__ == "__main__":
    raise SystemExit(main())

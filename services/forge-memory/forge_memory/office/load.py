"""The half beside the database: take finished packets from a folder, check every line, and save what the rules here allow.

python -m forge_memory.office.load <firm database> --batches packets --rules rules.json --list files.jsonl
It can be stopped and started again; a packet that comes twice changes nothing. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import json
import multiprocessing as mp
import sys
import time
from collections import Counter
from collections.abc import Callable
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from dataclasses import dataclass
from pathlib import Path

import psycopg

from ..config import Settings, kind_of
from ..db import login
from .batch import READY, BadLine, lines, rules_mark
from .listing import ALL_KINDS, BadList, read_list, rights_of
from .names import places_of_folders
from .read_there import table_of
from .rules import Rights, Rules, RulesError
from .save import Projects, Saver
from .settle import TooManyGone, settle


@dataclass(frozen=True)
class Task:
    """What every worker needs to know."""

    settings: Settings
    database: str
    rights: Rights
    projects: tuple[dict, ...]
    listed: frozenset[str]
    kinds: tuple[str, ...]
    limit: int


def _begin(task: Task) -> None:
    global TASK, SAVER
    loader, worker = (login(task.settings, task.database, group, autocommit=True) for group in ("loader", "worker"))
    TASK, SAVER = task, Saver(loader, worker, task.rights, task.listed, Projects(loader, task.projects, task.rights) if task.projects else None)


def _packet(file: Path) -> tuple[Path, Counter, bool]:
    """(packet, counts, is it done?). A packet with a problem of the database stays where it is, for the next run."""
    counts, whole = Counter(), True
    try:
        for line in lines(file):
            if isinstance(line, BadLine):
                counts["?", f"REFUSED: {line}"] += 1
            elif line.entry.kind in TASK.kinds:
                told = _save(line)
                counts[line.entry.kind, told] += 1
                whole = whole and not told.startswith("failed")
            if TASK.limit and sum(counts.values()) >= TASK.limit:
                return file, counts, False
    except BadLine as problem:
        counts["?", f"REFUSED: {problem}"] += 1
        whole = False
    return file, counts, whole


def _save(line: object) -> str:
    for turn in range(3):
        try:
            return SAVER.save(line)
        except (psycopg.errors.DeadlockDetected, psycopg.errors.SerializationFailure):
            time.sleep(0.2 * (turn + 1))
        except psycopg.errors.RaiseException as problem:
            return "erased before, stays away" if "erased" in str(problem) else "failed: refused by the database"
        except psycopg.OperationalError:
            raise
        except psycopg.Error as problem:  # one file must not stop the others; the kind of the problem is counted
            return f"failed: {type(problem).__name__}"
    return "failed: the database was too busy"


def _put_away(file: Path) -> None:
    done = file.parent / "loaded"
    done.mkdir(mode=0o700, exist_ok=True)
    file.replace(done / file.name)


def load(task: Task, folder: Path, workers: int, tell: Callable[[str], None] = print) -> Counter:
    """All packets that lie ready, oldest first."""
    files, total, start = sorted(folder.glob(READY)), Counter(), time.monotonic()
    other_rules = sum(_mark(file) != task.rights.rules.mark for file in files)
    if other_rules:
        tell(f"LOOK: {other_rules} packets were made with another set of rules. The stricter of the two decides for each file.")
    if workers <= 1:
        _begin(task)
        results = map(_packet, files)
        try:
            for n, result in enumerate(results, 1):
                _one_done(result, total, n, len(files), start, tell)
                if task.limit and sum(total.values()) >= task.limit:
                    break
        finally:
            SAVER.loader.close()
            SAVER.worker.close()
        return total
    with ProcessPoolExecutor(workers, mp_context=mp.get_context("spawn"), initializer=_begin, initargs=(task,)) as pool:
        waiting, n = {pool.submit(_packet, file) for file in files}, 0
        while waiting:
            done, waiting = wait(waiting, return_when=FIRST_COMPLETED)
            for one in done:
                n += 1
                _one_done(one.result(), total, n, len(files), start, tell)
    return total


def _one_done(result: tuple[Path, Counter, bool], total: Counter, n: int, of: int, start: float, tell: Callable[[str], None]) -> None:
    file, counts, whole = result
    total.update(counts)
    if whole:
        _put_away(file)
    tell(f"packet {n} of {of}: {sum(counts.values())} files, {time.monotonic() - start:.0f}s{'' if whole else ', stays for the next run'}")


def _mark(file: Path) -> str:
    try:
        return rules_mark(file)
    except (BadLine, OSError, EOFError):
        return ""


def read_projects(file: Path | None) -> tuple[dict, ...]:
    """[{"server", "prefix", "name", "project"?}]. project: its number in the app, when the app already has it."""
    if file is None:
        return ()
    try:
        given = json.loads(file.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as problem:
        raise RulesError(f"the projects can not be read ({type(problem).__name__})") from None
    for one in given if isinstance(given, list) else [None]:
        named = isinstance(one, dict) and {"server", "prefix", "name"} <= set(one) <= {"server", "prefix", "name", "project"}
        if not named or not all(isinstance(value, str) and value for value in one.values()) or not one["prefix"].startswith("/") or not one["prefix"].strip("/"):
            raise RulesError("each project needs server, prefix (from the top) and name")
    return tuple(given)


def _arguments(words: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="load", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--batches", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--list", type=Path, required=True, help="the same list of the drive: it tells which files moved, went away or lie in a closed folder too")
    parser.add_argument("--projects", type=Path, help="which folders are projects")
    parser.add_argument("--kinds", default=",".join(ALL_KINDS))
    parser.add_argument("--limit", type=int, default=0, help="files of one packet, to try it out")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--follow", type=float, default=0, help="keep looking for new packets until none came for so many minutes")
    parser.add_argument("--again", action="store_true", help="also take the packets that were loaded before, for example after a folder was opened")
    parser.add_argument("--many-gone-is-right", action="store_true")
    return parser.parse_args(words)


def _own_list(file: Path, rules: Rules) -> tuple[Rights, frozenset[str]]:
    """Copies and living places by our own reading of the list, so a wrong packet can not hide a closed copy."""
    entries, _ = read_list(file)
    return rights_of(entries, rules), frozenset(entry.place for entry in entries) | frozenset(places_of_folders(entries))


def main(words: list[str] | None = None) -> int:
    args = _arguments(words)
    try:
        if kind_of(args.database) != "firm":
            raise RulesError("office files go into a firm's own database, never into the library")
        rules, projects = Rules.read(args.rules), read_projects(args.projects)
        rights, listed = _own_list(args.list, rules)
        task = Task(Settings.from_env(), args.database, rights, projects, listed, tuple(args.kinds.split(",")), args.limit)
        with login(task.settings, args.database, "loader", autocommit=True) as con:
            print("rights before:", _said(settle(con, rights, listed, many_gone_is_right=args.many_gone_is_right)), flush=True)
    except (RulesError, BadList, TooManyGone, ValueError) as problem:
        print(f"NOTHING LOADED: {problem}")
        return 2
    if args.again:
        for file in (args.batches / "loaded").glob(READY):
            file.replace(args.batches / file.name)
    total, quiet = Counter(), time.monotonic()
    while True:
        if list(args.batches.glob(READY)):
            found = load(task, args.batches, args.workers, lambda line: print(line, flush=True))
            total.update(found)
            quiet = time.monotonic() if any(not what.startswith(("failed", "REFUSED")) for _, what in found) else quiet
        if args.limit or time.monotonic() - quiet >= 60 * args.follow:
            break
        time.sleep(min(20.0, 60 * args.follow))
    with login(task.settings, args.database, "loader", autocommit=True) as con:
        print("rights after:", _said(settle(con, rights, listed, many_gone_is_right=True, sweep=False)))
    print(table_of(total, "result") if total else "no packets")
    bad = sum(n for (_, what), n in total.items() if what.startswith(("failed", "REFUSED")))
    print(f"DONE {sum(total.values())} files, {bad} with a problem")
    return 1 if bad else 0


def _said(counts: Counter) -> str:
    return ", ".join(f"{what} {n}" for what, n in counts.items())


if __name__ == "__main__":
    sys.exit(main())

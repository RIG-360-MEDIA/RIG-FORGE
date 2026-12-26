"""One look at the office drive: new and changed files become searchable, deleted and closed files leave. It is run by a timer.

python -m forge_memory.office.intake <firm database> --state folder --rules rules.json --baseline list.jsonl [--dry-run]
The reading, loading, rights and search steps are the ones that are used by hand. It prints and logs counts, never names.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import time
from collections import Counter
from collections.abc import Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from ..config import Settings, kind_of
from ..db import login
from . import batch, load, names
from .drive_changes import (
    Changes,
    Connector,
    compare,
    confirm,
    write_list,
    write_private,
)
from .limits import MB, Limits, Pause, go_gently
from .listing import ALL_KINDS, Entry, plan, read_list, rights_of
from .rules import Rights, Rules
from .save import Saver
from .settle import settle

READ_KINDS = (*ALL_KINDS, *batch.OPENED_KINDS)  # opened for their words; every other kind is known by name
TRIES = 3  # a file that fails this often is left for a person
SETTLE_EVERY, SWEEP_FOR = 6 * 3600, 48 * 3600


class Busy(RuntimeError):
    """Another run holds the lock."""


@contextlib.contextmanager
def only_one(file: Path) -> Iterator[None]:
    """The lock ends with the process, however it ends."""
    with open(file, "a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise Busy from None
        yield


def pick(current: dict[str, Entry], changes: Changes, rules: Rules, failed: dict[str, int], most: int) -> tuple[list[Entry], list[Entry], int]:
    """(to take now, nothing to do for them, left for the next run). Newest first."""
    fresh = sorted([*changes.new, *changes.changed], key=lambda entry: (-entry.modified, entry.place))
    jobs, _ = plan(_with_copies(current, fresh), rules, READ_KINDS)
    opened = {one.place for job in jobs for one in (job.entry, *job.others)}
    wanted, idle = [], []
    for entry in fresh:
        closed = not rules.who(entry.server, entry.path)
        skipped = entry.kind in READ_KINDS and entry.place not in opened
        (idle if closed or skipped or failed.get(entry.place, 0) >= TRIES else wanted).append(entry)
    return wanted[:most], idle, max(0, len(wanted) - most)


def _with_copies(current: dict[str, Entry], some: Sequence[Entry]) -> list[Entry]:
    """The files and every other place of the same name and size: the strictest of them decides who may see each."""
    same = {(entry.name.casefold(), entry.size) for entry in some}
    return [entry for entry in current.values() if (entry.name.casefold(), entry.size) in same]


def listed_places(current: dict[str, Entry]) -> frozenset[str]:
    return frozenset(current) | frozenset(names.places_of_folders(current.values()))


def read_and_load(settings: Settings, database: str, connector: str, work: Path, rules: Rules, rights: Rights, listed: frozenset[str],
                  current: dict[str, Entry], take: Sequence[Entry], workers: int, rules_file: Path) -> tuple[set[str], set[str], set[str]]:
    """(places that are done, fingerprints whose search entries may be new, fingerprints with pages that are pictures)"""
    from .read_there import Drive, Run

    places = {entry.place for entry in take if entry.kind in READ_KINDS}
    done, touched, scans = set(), set(), set()
    if not places:
        return done, touched, scans
    jobs, _ = plan(_with_copies(current, [e for e in take if e.place in places]), rules, READ_KINDS)
    jobs = [job for job in jobs if places & {one.place for one in (job.entry, *job.others)}]
    shutil.rmtree(work, ignore_errors=True)  # our own packets of the run before; they are in the database
    work.mkdir(parents=True, mode=0o700)
    run = Run(Drive(connector, workers), work, rules, Limits(bytes=300 * MB, seconds=120, memory=2000 * MB), Pause(work, 4000 * MB, 5000 * MB), tell=lambda _: None)
    run.go(jobs, workers)
    for file in work.glob(batch.READY):
        for line in batch.lines(file):
            if not isinstance(line, batch.BadLine):
                touched.add(line.hash)
                if line.read and any(page.kind in ("picture", "skipped") for page in line.read.pages):
                    scans.add(line.hash)
                done |= {server + path for server, path in line.places}
    counts = load.load(load.Task(settings, database, rights, (), listed, READ_KINDS, 0), work, 1, tell=lambda _: None)
    if any(what.startswith(("failed", "REFUSED")) for _, what in counts):
        done, touched, scans = set(), set(), set()  # all of them are tried again
    return done & places, touched, scans


def save_by_name(settings: Settings, database: str, rules: Rules, rights: Rights, listed: frozenset[str], current: dict[str, Entry],
                 take: Sequence[Entry]) -> tuple[set[str], set[str]]:
    """Drawings, pictures and the rest that is not opened: an entry with name, folder and day."""
    places = {entry.place for entry in take if entry.kind not in READ_KINDS}
    done, touched = set(), set()
    if not places:
        return done, touched
    folders = {(entry.server, entry.path.rsplit("/", 1)[0]) for entry in take if entry.place in places}
    near = [entry for entry in current.values() if (entry.server, entry.path.rsplit("/", 1)[0]) in folders and entry.kind not in READ_KINDS]
    ready, _ = names.lines(near, rules, int(time.time()))
    of_folders = {f"{server}{above}/{name}" for server, above in folders for name in (names.PICTURES, names.OTHERS)}
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        saver = Saver(loader, worker, rights, listed)
        for line, words in ready:
            here = {server + path for server, path in line.places}
            if here & (places | of_folders):
                saver.save(line, words)
                touched.add(line.hash)
                done |= here
    return places, touched  # a file that has no entry of its own (a picture of a closed folder) is done too


def read_scans(settings: Settings, database: str, connector: str, state: Path, hashes: set[str], most_pages: int) -> None:
    from . import scans
    from .scans_there import prepare, write_frame

    if not hashes or not most_pages:
        return
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        stream, pages = io.BytesIO(), 0
        with ThreadPoolExecutor(2) as pool:
            for job in scans.jobs(worker, loader, set()):
                if job[0] in hashes and pages + len(job[4]) <= most_pages:
                    write_frame(stream, *prepare(job, connector, pool))
                    pages += len(job[4])
        if pages:
            write_frame(stream, {"end": 0}, [])
            stream.seek(0)
            scans.take(stream, scans.Taker(worker, loader, state / "done-scans.jsonl"), 2, tell=lambda _: None)


@contextlib.contextmanager
def card(script: Path | None, megabytes: int = 3000) -> Iterator[bool]:
    """True when the graphics card is ours for this step."""
    got = bool(script and script.exists()) and subprocess.run(["bash", str(script), "take", "intake", str(megabytes)], capture_output=True, check=False).returncode == 0
    try:
        yield got
    finally:
        if got:
            subprocess.run(["bash", str(script), "give", "intake"], capture_output=True, check=False)


def index(settings: Settings, database: str, build: str, hashes: set[str], card_script: Path | None, cpu_passages: int, quiet_under: int = 300) -> int:
    """Brings the search copy up for these files. With a short queue the usual worker does everything that waits (also what was closed or
    deleted). With a long queue only these files are written, and they stay in the queue for the big run. Returns passages left unwritten."""
    from ..index.embed import OwnEmbedder
    from ..index.run import open_store
    from ..index.words import sparse_passage
    from ..index.worker import Worker, read_file

    with login(settings, database, "worker", autocommit=True) as con:
        number = con.execute("SELECT id FROM index_build WHERE name = %s", (build,)).fetchone()[0]
        waiting = con.execute("SELECT count(DISTINCT hash) FROM index_job WHERE done_at IS NULL").fetchone()[0]
        if not hashes and (waiting == 0 or waiting > quiet_under):
            return 0
        states = {h: read_file(con, h) for h in sorted(hashes)}
        passages = sum(len(state.entries) for state in states.values())
        with card(card_script) as ours:
            if not ours and passages > cpu_passages:
                return passages
            embedder = OwnEmbedder(device="cuda" if ours else "cpu", batch=16 if ours else 4)
            store = open_store(con, database, build)
            worker = Worker(con, store, embedder, number)
            if waiting <= quiet_under:
                worker.run_until_quiet()
                return 0
            for file_hash, state in states.items():
                if state.entries:
                    store.put(file_hash, state.n, state.entries, worker._meanings(state), [sparse_passage(text) for text in state.texts])
                    store.drop_older(file_hash, state.n)
    return 0


def _load_json(file: Path) -> dict:
    return json.loads(file.read_text("utf8")) if file.exists() else {}


def look(args: argparse.Namespace, settings: Settings, counts: Counter) -> None:
    state: Path = args.state
    kept = state / "list.jsonl"
    rules = Rules.read(args.rules)
    before = {entry.place: entry for entry in read_list(kept if kept.exists() else args.baseline)[0]}
    connector = Connector(args.connector)
    start = time.monotonic()
    seen = {}
    for server in connector.servers():
        got = connector.files(server)
        if got is None:
            counts["drives not listed"] += 1
        else:
            seen[server] = got
    counts["listing seconds"] = round(time.monotonic() - start)
    if not seen:
        raise RuntimeError("no drive could be listed")
    counts["seen"] = sum(map(len, seen.values()))
    changes = compare(before, seen)
    gone = confirm(changes.missing, connector.folder, args.folders)
    counts.update({"new": len(changes.new), "changed": len(changes.changed), "not in list": len(changes.missing), "gone": len(gone), "short lists": len(changes.short)})

    current = {**before, **{entry.place: entry for entry in (*changes.new, *changes.changed)}}
    for entry in gone:
        current.pop(entry.place, None)
    failed = _load_json(state / "failed.json")
    take, idle, left = pick(current, changes, rules, failed, args.max_take)
    counts.update({"to take": len(take), "nothing to do": len(idle), "left for later": left})
    rights, listed = rights_of(current.values(), rules), listed_places(current)
    memory = _load_json(state / "settled.json")
    now = time.time()
    due = bool(gone) or memory.get("rules") != rules.mark or now - memory.get("at", 0) > SETTLE_EVERY or (
        now - memory.get("gone at", 0) < SWEEP_FOR and now - memory.get("at", 0) > 3600)
    if args.dry_run:
        with login(settings, args.database, "loader", autocommit=True) as con:
            places = con.execute("SELECT source_key FROM item_place WHERE gone_at IS NULL").fetchall()
        counts["library places not in our list"] = sum(key not in listed for (key,) in places)
        return

    if due:
        with login(settings, args.database, "loader", autocommit=True) as con:
            for what, n in settle(con, rights, listed).items():
                if what != "files looked at":
                    counts["rights: " + what.split(":")[0]] += n
        write_private(state / "settled.json", json.dumps({"rules": rules.mark, "at": now, "gone at": now if gone else memory.get("gone at", 0)}))

    done, touched, scans = read_and_load(settings, args.database, args.connector, state / "packets", rules, rights, listed, current, take, args.workers, args.rules)
    named, more = save_by_name(settings, args.database, rules, rights, listed, current, take)
    done, touched = done | named, touched | more
    read_scans(settings, args.database, args.connector, state, scans, args.scan_pages)
    counts["taken"] = len(done)
    counts["failed"] = len(take) - len(done)

    for entry in take:
        if entry.place not in done:
            failed[entry.place] = failed.get(entry.place, 0) + 1
    write_private(state / "failed.json", json.dumps(failed))
    # what is in the list counts as known: what was taken, what needs nothing; the rest is found again by the next look
    known = dict(before)
    for entry in gone:
        known.pop(entry.place, None)
    known.update({entry.place: entry for entry in (*idle, *(e for e in take if e.place in done))})
    write_list(kept, known.values())
    counts["passages left"] = index(settings, args.database, args.build, touched, args.card, args.cpu_passages)


def report(state: Path, counts: Counter, seconds: float, problem: str) -> None:
    """One line in the log, and the small file that the health page reads."""
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    said = " ".join(f"{name.replace(' ', '_').replace(':', '')}={counts[name]}" for name in sorted(counts))
    with open(state / "intake.log", "a", encoding="utf8") as handle:
        handle.write(f"{stamp} seconds={seconds:.0f} {said}{' error=' + problem if problem else ''}\n")
    last = _load_json(state / "status.json")
    write_private(state / "status.json", json.dumps({
        "last_run": stamp, "ok": not problem, "last_good_run": stamp if not problem else last.get("last_good_run"), "seconds": round(seconds),
        "seen": counts["seen"], "taken": counts["taken"], "failed": counts["failed"], "error": problem or None}))


def _arguments(words: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="intake", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--baseline", type=Path, required=True, help="the list the library was loaded from; used until the first run has written its own")
    parser.add_argument("--connector", default="http://127.0.0.1:8787")
    parser.add_argument("--build", default="p1")
    parser.add_argument("--card", type=Path, help="card.sh; without it the processor writes the search entries")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--max-take", type=int, default=40, help="files of one run; the rest is for the next one")
    parser.add_argument("--folders", type=int, default=300, help="folders asked at most about files that are not in the list")
    parser.add_argument("--scan-pages", type=int, default=100)
    parser.add_argument("--cpu-passages", type=int, default=200)
    parser.add_argument("--dry-run", action="store_true", help="only count; nothing is written")
    return parser.parse_args(words)


def main(words: list[str] | None = None) -> int:
    args = _arguments(words)
    if kind_of(args.database) != "firm":
        print("NOTHING DONE: office files are in a firm's own database")
        return 2
    args.state.mkdir(parents=True, exist_ok=True, mode=0o700)
    counts, problem, start = Counter(), "", time.monotonic()
    try:
        with only_one(args.state / "lock"):
            go_gently()
            try:
                look(args, Settings.from_env(), counts)
            except Exception as error:  # noqa: BLE001  only the kind: the words of an error can hold names of files
                problem = type(error).__name__
            if args.dry_run:
                print("DRY RUN", dict(counts), problem)
            else:
                report(args.state, counts, time.monotonic() - start, problem)
                print("DONE", dict(counts), problem)
    except Busy:
        print("another run is still going; nothing done")
        return 0
    return 1 if problem else 0


if __name__ == "__main__":
    sys.exit(main())

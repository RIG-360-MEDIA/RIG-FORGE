"""The half beside the drive for drawings, 3D models, design files and videos: the preview picture they carry and the words inside them. The original is only read.

python -m forge_memory.office.insides_there --list files.jsonl --rules rules.json --out inside-packets --file-mb 40
Newest first. The same rules as for documents: closed folders, identity papers and program folders are left out, and of copies only one is fetched. The copies that Revit
and other programs keep of older states are left out too. It can be stopped and started again. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import json
import re
import signal
import sys
import threading
import time
from collections import Counter
from collections.abc import Sequence
from multiprocessing.connection import Connection
from pathlib import Path

from .child import READY, Reader
from .inside import OPENERS, look_inside
from .limits import MB, Limits, Pause, cap_own_memory, go_gently
from .listing import BadList, Entry, Job, plan, read_list
from .pictures_there import PictureRun
from .batch import Writer
from .read_there import Drive, NotFetched, table_of
from .readers import Read
from .rules import Rules, RulesError

INSIDE_READER = ("office-insides", "1")
KINDS = ("drawing", "model", "design", "video")
# The third version of a model is model.0003.rvt; the model itself is model.rvt.
OLD_STATE = re.compile(r"\.\d{4}\.(rvt|rfa)$|_backup/|/backups?/|_recover\w*\.dwg$|\.skb$|/autosave/", re.I)


def is_old_state(entry: Entry) -> bool:
    return bool(OLD_STATE.search(entry.path))


def chosen(jobs: Sequence[Job], most: int, kinds: Sequence[str] = KINDS) -> tuple[list[Job], Counter]:
    """What can be opened, small and new ones first: five years of drawings before one film."""
    ready, counts = [], Counter()
    for job in jobs:
        entry = job.entry
        why = ("not opened yet" if entry.ending not in OPENERS else "a copy the program keeps" if is_old_state(entry) else "too large for now" if entry.size > most
               else "empty" if entry.size < 200 else "")
        if why or entry.kind not in kinds:
            counts[entry.kind, why or "not asked for"] += 1
        else:
            ready.append(job)
    return sorted(ready, key=lambda job: (-job.entry.modified, job.entry.size)), counts


def _serve(line: Connection, limits: Limits) -> None:
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    go_gently()
    import PIL.Image  # noqa: F401

    cap_own_memory(limits.memory)
    line.send_bytes(READY)
    while True:
        try:
            ending = line.recv_bytes().decode()
            data = line.recv_bytes()
        except (EOFError, OSError):
            return
        line.send_bytes(json.dumps(look_inside(ending, data)).encode())


class InsideRun(PictureRun):
    def __init__(self, drive: Drive, out: Path, rules: Rules, limits: Limits, pause: Pause, tell=print) -> None:
        super().__init__(drive, out, rules, limits, pause, tell)
        self.writer = Writer(out, rules.mark, INSIDE_READER)

    def _reader(self) -> Reader:
        return Reader(self.limits, target=_serve)

    def _read(self, job: Job, reader: Reader) -> None:
        try:
            file_hash, data = self.drive.fetch(job.entry, self.limits.bytes)
        except NotFetched:
            return self._count(job, "failed: not fetched")
        got = Read("too_big") if data is None else reader.ask(job.entry.ending, data)
        got = {"problem": got.state} if isinstance(got, Read) else json.loads(got)
        self.bytes, self.pages = self.bytes + job.entry.size, self.pages + 1
        line = json.dumps({"entry": list(job.entry.key), "others": [[other.server, other.path] for other in job.others], "who": list(job.who), "hash": file_hash,
                           "at": int(time.time()), "inside": got})
        with self._write:
            self.finished.add(job, file_hash)
            if self.writer.add(line):
                self.finished.keep()
        return self._count(job, f"by name only: {got['problem']}" if "problem" in got
                           else " and ".join(name for name, there in (("picture", got["small"]), ("words", got["words"])) if there) or "nothing inside")


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="insides_there", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--list", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--connector", default="http://127.0.0.1:8787")
    parser.add_argument("--kinds", nargs="+", choices=KINDS, default=list(KINDS))
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--file-mb", type=int, default=40)
    parser.add_argument("--free-memory-mb", type=int, default=6000)
    parser.add_argument("--free-disk-mb", type=int, default=12000)
    parser.add_argument("--plan-only", action="store_true")
    args = parser.parse_args(words)
    try:
        rules, (entries, bad) = Rules.read(args.rules), read_list(args.list)
        drive = Drive(args.connector, args.workers)
    except (RulesError, BadList, ValueError) as problem:
        print(f"NOTHING READ: {problem}")
        return 2
    jobs, left_out = plan(entries, rules, KINDS)
    left_out.pop(("other", "not a kind of this step"), None)
    ready, more = chosen(jobs, args.file_mb * MB, args.kinds)
    kinds = Counter(job.entry.kind for job in ready)
    print(f"{len(entries)} files in the list ({bad} lines not usable), to fetch: {dict(kinds)}, {sum(job.entry.size for job in ready) / 1e9:.1f} GB", flush=True)
    print(table_of(left_out + more, "left out"), flush=True)
    if args.plan_only:
        return 0
    go_gently()
    args.out.mkdir(parents=True, exist_ok=True)
    run = InsideRun(drive, args.out, rules, Limits(bytes=args.file_mb * MB, seconds=60, memory=2500 * MB), Pause(args.out, args.free_memory_mb * MB, args.free_disk_mb * MB))
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, lambda *_: run.stop.set())
    counts = run.go(ready[: args.limit] if args.limit else ready, args.workers)
    print(table_of(counts, "result"))
    failed = sum(n for (_, what), n in counts.items() if what.startswith("failed"))
    print("STOPPED: start again to go on" if run.stop.is_set() else f"DONE {sum(counts.values())} files, {failed} failed")
    return 1 if failed or run.stop.is_set() else 0


if __name__ == "__main__":
    sys.exit(main())

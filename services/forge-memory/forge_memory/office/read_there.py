"""The half beside the drive: read the office's files there and write only their text, in packets that the other half loads.

python -m forge_memory.office.read_there --list files.jsonl --rules rules.json --out packets
It can be stopped (Ctrl-C) and started again: files that are done are not fetched again. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import signal
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path

from .batch import OPENED_KINDS, READER_VERSION, Writer, write_line
from .child import Reader
from .identity import look
from .limits import MB, Limits, Pause, go_gently, room
from .listing import ALL_KINDS, BadList, Entry, Job, plan, read_list
from .readers import Page, Read
from .rules import Rules, RulesError

BIG = 50 * MB  # only one of these at a time
PRIVATE = "private"  # stands for the fingerprint of an identity paper, so that it is not fetched again
LOCAL = ("127.0.0.1", "localhost", "::1")


class NotFetched(RuntimeError):
    """The drive did not give the file; it is tried again in the next run."""

MOST_FETCHED = 1 << 30


class Drive:
    """The connector on this same computer. It must be this computer: the names of files are in the request."""

    def __init__(self, address: str, at_once: int, wait: float = 120) -> None:
        if urllib.parse.urlsplit(address).hostname not in LOCAL:
            raise ValueError("the connector must be on this computer")
        self.address, self.wait = address.rstrip("/"), wait
        self.turn = threading.Semaphore(at_once)
        self.open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open

    def fetch(self, entry: Entry, most: int) -> tuple[str, bytes | None]:
        """(fingerprint, bytes). A file over the limit only gets its fingerprint; nothing is ever written to the disk here."""
        question = urllib.parse.urlencode({"server": entry.server, "path": entry.path})
        seal, kept, size = hashlib.sha256(), bytearray(), 0
        with self.turn, room(entry.size):
            try:
                with self.open(f"{self.address}/download?{question}", timeout=self.wait) as answer:
                    said = answer.headers.get("Content-Length")
                    while part := answer.read(MB):
                        size += len(part)
                        seal.update(part)
                        if size <= most:
                            kept += part
                        else:
                            kept.clear()
            except (urllib.error.URLError, OSError, ValueError) as problem:
                raise NotFetched(type(problem).__name__) from None
        if size == 0 or (said is not None and int(said) != size):
            raise NotFetched("not complete")
        return seal.hexdigest(), bytes(kept) if size <= most else None


class Finished:
    """What is done, without any name: a mark of the list entry, the file's fingerprint, and a mark of its names and places."""

    def __init__(self, folder: Path) -> None:
        self.file, self.known, self.fresh = folder / "finished.jsonl", {}, []
        if self.file.exists():
            for line in self.file.read_text(encoding="utf8").splitlines():
                try:
                    entry, file_hash, rights = json.loads(line)
                    self.known[entry] = (file_hash, rights)
                except ValueError:  # the last line of a run that was cut off
                    continue

    @staticmethod
    def mark(*parts: object) -> str:
        return hashlib.sha256(json.dumps(parts).encode()).hexdigest()[:40]

    def entry(self, entry: Entry) -> str:
        return self.mark(READER_VERSION, *entry.key)

    def rights(self, job: Job) -> str:
        return self.mark(job.who, [job.entry.place], sorted(other.place for other in job.others))

    def of(self, job: Job) -> tuple[str, bool] | None:
        """(fingerprint, are names and places the same?) when any copy of this file was read."""
        for entry in (job.entry, *job.others):
            if (found := self.known.get(self.entry(entry))) is not None:
                return found[0], found[1] == self.rights(job)
        return None

    def add(self, job: Job, file_hash: str) -> None:
        self.fresh.append([self.entry(job.entry), file_hash, self.rights(job)])

    def keep(self) -> None:
        """Only after the packet has its real name: what is remembered as done has really been written."""
        with os.fdopen(os.open(self.file, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "a", encoding="utf8") as handle:
            handle.writelines(json.dumps(line) + "\n" for line in self.fresh)
        self.known.update({entry: (file_hash, rights) for entry, file_hash, rights in self.fresh})
        self.fresh = []


def without_identity(read: Read) -> Read | None:
    """None when the file is an identity paper. A long file that holds one keeps its other pages."""
    whole, pages = look([page.text for page in read.pages])
    if whole or look([" ".join(cell for row in (table.header, *table.rows[:60]) for cell in row) for table in read.tables])[1]:
        return None
    if not pages:
        return read
    kept = tuple(Page(page.n, "skipped") if n in pages else page for n, page in enumerate(read.pages))
    return Read("partly", kept, read.tables, (*read.problems, "pages with identity papers were left out"))


class Run:
    """Several threads fetch and wait; each has its own reading process."""

    def __init__(self, drive: Drive, out: Path, rules: Rules, limits: Limits, pause: Pause, tell: Callable[[str], None] = print) -> None:
        self.drive, self.limits, self.pause, self.tell = drive, limits, pause, tell
        self.writer, self.finished = Writer(out, rules.mark), Finished(out)
        self.counts, self.stop = Counter(), threading.Event()
        self.big, self._write, self._next = threading.Lock(), threading.Lock(), threading.Lock()
        self.pages, self.bytes, self.start = 0, 0, time.monotonic()

    def go(self, jobs: Iterable[Job], workers: int) -> Counter:
        queue = iter(jobs)
        threads = [threading.Thread(target=self._work, args=(queue,)) for _ in range(workers)]
        for thread in threads:
            thread.start()
        try:
            while any(thread.is_alive() for thread in threads):
                threads[0].join(0.5)
                time.sleep(0.05)
        except KeyboardInterrupt:
            self.stop.set()
        for thread in threads:
            thread.join()
        with self._write:
            self.writer.close()
            self.finished.keep()
        return self.counts

    def _reader(self) -> Reader:
        return Reader(self.limits)

    def _work(self, queue: Iterator[Job]) -> None:
        reader = self._reader()
        try:
            while not self.stop.is_set():
                self.pause.wait(self.stop)
                with self._next:
                    job = next(queue, None)
                if job is None or self.stop.is_set():
                    return
                try:
                    self._one(job, reader)
                except Exception as problem:  # one file must not end the run; the kind of the problem is counted
                    self._count(job, f"failed: {type(problem).__name__}")
        finally:
            reader.close()

    def _one(self, job: Job, reader: Reader) -> None:
        known = self.finished.of(job)
        if known is not None and known[0] == PRIVATE:
            return self._count(job, "identity paper")
        if known is not None:
            if not known[1]:
                self._send(job, known[0], None)
            return self._count(job, "done before" if known[1] else "new names or places")
        if job.entry.size > BIG:
            with self.big:
                return self._read(job, reader)
        return self._read(job, reader)

    def _read(self, job: Job, reader: Reader) -> None:
        largest = int(os.environ.get("FORGE_MOST_FETCH_MB", "0")) << 20
        if largest and job.entry.size > largest:
            return self._count(job, "left for later: large")
        if job.entry.size > max(self.limits.bytes, MOST_FETCHED):  # the connector keeps a file on its disk while it sends it
            return self._count(job, "not fetched: far over the size limit")
        try:
            file_hash, data = self.drive.fetch(job.entry, self.limits.bytes)
        except NotFetched:
            return self._count(job, "failed: not fetched")
        read = Read("too_big", problems=("the file is too large",)) if data is None else reader.read(_kind(job, data), data)
        self.bytes, self.pages = self.bytes + job.entry.size, self.pages + len(read.pages)
        read = without_identity(read)
        if read is None:
            with self._write:
                self.finished.add(job, PRIVATE)
            return self._count(job, "identity paper")
        self._send(job, file_hash, read)
        self._count(job, "read" if read.state in ("ok", "partly") else f"by name only: {read.state}")

    def _send(self, job: Job, file_hash: str, read: Read | None) -> None:
        line = write_line(job, file_hash, read)
        with self._write:
            self.finished.add(job, file_hash)
            if self.writer.add(line):
                self.finished.keep()

    def _count(self, job: Job, what: str) -> None:
        with self._write:
            self.counts[job.entry.kind, what] += 1
            done = sum(self.counts.values())
            if done % 500 == 0:
                spent = max(1.0, time.monotonic() - self.start)
                self.tell(f"{done} files, {self.pages} pages, {self.bytes / MB / spent:.1f} MB/s, {spent / 60:.0f} minutes")


def _kind(job: Job, data: bytes) -> str:
    """Some files with an old ending are new inside. What is opened by archives.py goes with its ending: "archive:zip"."""
    new = {"doc": "word", "xls": "excel", "ppt": "slides"}.get(job.entry.ending)
    if new and data.startswith(b"PK\x03\x04"):
        return new
    return f"{job.entry.kind}:{job.entry.ending}" if job.entry.kind in ("old", *OPENED_KINDS) else job.entry.kind


def mixed(jobs: list[Job], each: int) -> list[Job]:
    """A random "each" files of every kind."""
    kinds: dict[str, list[Job]] = {}
    for job in sorted(jobs, key=lambda job: job.entry.place):
        kinds.setdefault(job.entry.kind, []).append(job)
    pick = random.Random(41)
    return [job for _, some in sorted(kinds.items()) for job in pick.sample(some, min(each, len(some)))]


def table_of(counts: Counter, first: str = "kind") -> str:
    """Counts per kind as a small table. No names."""
    whats, kinds = sorted({what for _, what in counts}), sorted({kind for kind, _ in counts})
    rows = [[what, *(str(counts[kind, what] or "") for kind in kinds), str(sum(counts[kind, what] for kind in kinds))] for what in whats]
    rows.insert(0, [first, *kinds, "all"])
    wide = [max(len(row[c]) for row in rows) for c in range(len(rows[0]))]
    return "\n".join("  ".join(cell.ljust(w) if not c else cell.rjust(w) for c, (cell, w) in enumerate(zip(row, wide, strict=True))) for row in rows)


def _arguments(words: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="read_there", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--list", type=Path, required=True, help="one JSON array per line: server, path, size, modified")
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="folder for the packets")
    parser.add_argument("--connector", default="http://127.0.0.1:8787")
    parser.add_argument("--kinds", default=",".join(ALL_KINDS))
    parser.add_argument("--limit", type=int, default=0, help="stop after so many files")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--downloads", type=int, default=2, help="files fetched at once")
    parser.add_argument("--file-mb", type=int, default=300)
    parser.add_argument("--seconds", type=int, default=120, help="for one file")
    parser.add_argument("--memory-mb", type=int, default=2000, help="for one file")
    parser.add_argument("--free-memory-mb", type=int, default=6000, help="wait while less than this is free")
    parser.add_argument("--free-disk-mb", type=int, default=8000)
    parser.add_argument("--sample", type=int, default=0, help="only so many files of each kind, picked at random")
    parser.add_argument("--plan-only", action="store_true", help="count what would be read, fetch nothing")
    return parser.parse_args(words)


def main(words: list[str] | None = None) -> int:
    args = _arguments(words)
    kinds = args.kinds.split(",")
    if not set(kinds) <= {*ALL_KINDS, *OPENED_KINDS}:
        print(f"kinds are: {', '.join((*ALL_KINDS, *OPENED_KINDS))}")
        return 2
    try:
        rules, (entries, bad) = Rules.read(args.rules), read_list(args.list)
        drive = Drive(args.connector, args.downloads)
    except (RulesError, BadList, ValueError) as problem:
        print(f"NOTHING READ: {problem}")
        return 2
    jobs, left_out = plan(entries, rules, kinds)
    if unused := rules.unused((entry.server, entry.path) for entry in entries):
        print(f"LOOK: rules number {', '.join(map(str, unused[:40]))} fit no file in the list. A name may be written wrongly.")
    print(f"{len(entries)} files in the list ({bad} lines not usable), {len(jobs)} to read, {sum(job.entry.size for job in jobs) / 1e9:.1f} GB", flush=True)
    print(table_of(left_out, "left out"), flush=True)
    if args.plan_only:
        return 0
    if args.sample:  # a mixed trial: so many of each kind, the same ones every time
        jobs = mixed(jobs, args.sample)
    go_gently()
    limits = Limits(bytes=args.file_mb * MB, seconds=args.seconds, memory=args.memory_mb * MB)
    args.out.mkdir(parents=True, exist_ok=True)
    run = Run(drive, args.out, rules, limits, Pause(args.out, args.free_memory_mb * MB, args.free_disk_mb * MB))
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, lambda *_: run.stop.set())
    counts = run.go(jobs[: args.limit] if args.limit else jobs, args.workers)
    print(table_of(counts, "result"))
    failed = sum(n for (_, what), n in counts.items() if what.startswith("failed"))
    print("STOPPED: start again to go on" if run.stop.is_set() else f"DONE {sum(counts.values())} files, {failed} failed")
    return 1 if failed or run.stop.is_set() else 0


if __name__ == "__main__":
    sys.exit(main())

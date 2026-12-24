"""The half beside the drive, for pictures: make a small copy of each photo, render or scan, and send that. The original is only read.

python -m forge_memory.office.pictures_there --list files.jsonl --rules rules.json --out picture-packets
The same rules as for documents: closed folders, identity papers and program folders are left out, and of copies only one is fetched.
It can be stopped and started again. It prints counts, never names. No place where a photo was taken is kept, only its day and size.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import signal
import sys
import threading
import time
from collections.abc import Sequence
from datetime import datetime
from multiprocessing.connection import Connection
from pathlib import Path

from .batch import Writer
from .child import READY, Reader
from .limits import MB, Limits, Pause, cap_own_memory, go_gently
from .listing import BadList, Job, plan, read_list
from .read_there import BIG, Drive, NotFetched, Run, table_of
from .readers import Read
from .rules import Rules, RulesError

PICTURE_READER = ("office-pictures", "1")
SIDE, QUALITY, LEAST = 800, 76, 160  # dots of the longest side; anything smaller than LEAST is an icon
MOST_DOTS = 250_000_000
OPENED = ("JPEG", "PNG", "BMP", "DIB", "TIFF", "GIF", "WEBP", "PSD", "ICO")  # no kind that starts another program to be drawn
TAKEN, DAY = 36867, 306  # numbers of the two days inside a photo


def shrink(data: bytes) -> dict:
    """{"small": JPEG as text, "wide", "high", "taken"} or {"problem": why not}. Runs in the process that may break."""
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = MOST_DOTS
    try:
        with Image.open(io.BytesIO(data), formats=OPENED) as picture:
            wide, high = picture.size
            if max(wide, high) < LEAST:
                return {"problem": "an icon"}
            if wide * high > MOST_DOTS:
                return {"problem": "too large"}
            taken = _day(picture)
            picture.draft("RGB", (SIDE * 2, SIDE * 2))  # a JPEG can be opened small at once, which is many times faster
            upright = ImageOps.exif_transpose(picture)
            upright.thumbnail((SIDE, SIDE))
            if upright.mode in ("RGBA", "LA", "P"):  # what is see-through becomes white, not black
                upright = upright.convert("RGBA")
                paper = Image.new("RGBA", upright.size, "white")
                paper.alpha_composite(upright)
                upright = paper
            out = io.BytesIO()
            upright.convert("RGB").save(out, "JPEG", quality=QUALITY)
    except MemoryError:
        return {"problem": "too large"}
    except Exception as problem:  # noqa: BLE001  a broken picture breaks in many ways; only the kind is told
        return {"problem": f"not opened: {type(problem).__name__}"}
    return {"small": base64.b64encode(out.getvalue()).decode(), "wide": wide, "high": high, "taken": taken}


def _day(picture: object) -> str | None:
    try:
        exif = picture.getexif()
        said = exif.get_ifd(0x8769).get(TAKEN) or exif.get(DAY)
        day = datetime.strptime(str(said)[:10], "%Y:%m:%d") if said else None
    except Exception:  # noqa: BLE001
        return None
    return f"{day:%Y-%m-%d}" if day and 1990 <= day.year <= datetime.now().year else None


def _serve(line: Connection, limits: Limits) -> None:
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    go_gently()
    import PIL.Image  # noqa: F401

    cap_own_memory(limits.memory)
    line.send_bytes(READY)
    while True:
        try:
            line.recv_bytes()
            data = line.recv_bytes()
        except (EOFError, OSError):
            return
        line.send_bytes(json.dumps(shrink(data)).encode())


class PictureRun(Run):
    """As for documents, but what travels is a small picture. Pictures with other rights than their folder are not sent: see names.py."""

    def __init__(self, drive: Drive, out: Path, rules: Rules, limits: Limits, pause: Pause, tell=print) -> None:
        super().__init__(drive, out, rules, limits, pause, tell)
        self.writer = Writer(out, rules.mark, PICTURE_READER)

    def _reader(self) -> Reader:
        return Reader(self.limits, target=_serve)

    def _read(self, job: Job, reader: Reader) -> None:
        try:
            file_hash, data = self.drive.fetch(job.entry, self.limits.bytes)
        except NotFetched:
            return self._count(job, "failed: not fetched")
        got = Read("too_big") if data is None else reader.ask("picture", data)
        got = {"problem": got.state} if isinstance(got, Read) else json.loads(got)
        self.bytes, self.pages = self.bytes + job.entry.size, self.pages + 1
        line = json.dumps({"entry": list(job.entry.key), "others": [[other.server, other.path] for other in job.others], "who": list(job.who), "hash": file_hash,
                           "at": int(time.time()), "picture": got})
        with self._write:
            self.finished.add(job, file_hash)
            if self.writer.add(line):
                self.finished.keep()
        return self._count(job, "sent" if "small" in got else f"by name only: {got['problem']}")

    def _send(self, job: Job, file_hash: str, read: Read | None) -> None:
        """A picture that was sent before and has new names or places: the list itself tells them to the other half."""


def newest_first(jobs: Sequence[Job], big: int = BIG) -> list[Job]:
    return sorted((job for job in jobs if job.entry.size <= big), key=lambda job: -job.entry.modified)


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pictures_there", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--list", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--connector", default="http://127.0.0.1:8787")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--file-mb", type=int, default=50)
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
    jobs, left_out = plan(entries, rules, ("picture",))
    left_out.pop(("other", "not a kind of this step"), None)
    ready = newest_first(jobs, args.file_mb * MB)
    print(f"{len(entries)} files in the list ({bad} lines not usable), {len(ready)} pictures to fetch, {sum(job.entry.size for job in ready) / 1e9:.1f} GB, {len(jobs) - len(ready)} too large", flush=True)
    print(table_of(left_out, "left out"), flush=True)
    if args.plan_only:
        return 0
    go_gently()
    args.out.mkdir(parents=True, exist_ok=True)
    run = PictureRun(drive, args.out, rules, Limits(bytes=args.file_mb * MB, seconds=40, memory=1500 * MB), Pause(args.out, args.free_memory_mb * MB, args.free_disk_mb * MB))
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, lambda *_: run.stop.set())
    counts = run.go(ready[: args.limit] if args.limit else ready, args.workers)
    print(table_of(counts, "result"))
    failed = sum(n for (_, what), n in counts.items() if what.startswith("failed"))
    print("STOPPED: start again to go on" if run.stop.is_set() else f"DONE {sum(counts.values())} pictures, {failed} failed")
    return 1 if failed or run.stop.is_set() else 0


if __name__ == "__main__":
    sys.exit(main())

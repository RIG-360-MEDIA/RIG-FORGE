"""Read all papers of a state into the library. Safe to stop and start again: a paper that is read is skipped."""

from __future__ import annotations

import argparse
import ctypes
import gc
import logging
import multiprocessing as mp
import os
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool
from pathlib import Path
from typing import Any

from ..config import Settings
from ..db import login
from . import carry, lost_pages, save
from .cut import cut, keep_lost_text
from .paper import READER, READER_VERSION, read_pdf
from .vault import Found, files_of, papers

log = logging.getLogger("forge.read")


PICTURES = (".jpg", ".jpeg", ".png", ".tif", ".tiff")
SHEET = 842  # points: the long side of an A4 page


def as_pdf(picture: Path, folder: Path) -> Path:
    """A paper that was put on the site as a photo or a scan. It is read as a page of paper like any other scan."""
    from PIL import Image, ImageOps, ImageSequence

    with Image.open(picture, formats=("JPEG", "PNG", "TIFF")) as opened:
        pages = [ImageOps.exif_transpose(page).convert("RGB") for page in ImageSequence.Iterator(opened)]
    out = folder / "paper.pdf"
    pages[0].save(out, "PDF", save_all=True, append_images=pages[1:], resolution=max(max(pages[0].size) * 72 / SHEET, 36))
    return out


def printed_copy(fingerprint: str) -> Path | None:
    """A web page or a Word file has no pages. We print it once ourselves and keep the print under the fingerprint of the original, which stays the source."""
    folder = os.environ.get("FORGE_PRINTED_DIR")
    copy = Path(folder) / f"{fingerprint}.pdf" if folder else None
    return copy if copy and copy.is_file() else None


def _read_one(job: tuple[Settings, str, Found, int, bool, bool]) -> str:
    settings, database, found, threads, again, lost = job
    start = time.monotonic()
    more = {"site": found.site, "state": found.state, "printed_date": found.printed_date}
    with login(settings, database, "loader", autocommit=True) as con:
        file_hash = save.add_paper(con, found.file, title=found.title, address=found.address,
                                   more={k: v for k, v in more.items() if v}, who=["group:in-house"] if found.in_house else ["group:everyone"])
    if file_hash != found.fingerprint:
        return f"FAILED {found.fingerprint[:10]} the file is not what the collector saved"
    with login(settings, database, "worker", autocommit=True) as con:
        if not _mine(con, file_hash):
            return f"skipped {file_hash[:10]} another reader has it open"
        done = con.execute("SELECT 1 FROM reading WHERE hash = %s AND live AND reader = %s AND reader_version = %s",
                           (file_hash, READER, READER_VERSION)).fetchone()
        if done and not (again or lost):
            return f"skipped {file_hash[:10]} already read"
        kind = found.file.suffix.lower()
        ready = found.file if kind == ".pdf" else None if kind in PICTURES else printed_copy(file_hash)
        if ready is None and kind not in PICTURES:
            return f"FAILED {file_hash[:10]} not a PDF: {found.file.suffix}"
        if lost and done:
            with tempfile.TemporaryDirectory() as folder:
                said = lost_pages.find(con, file_hash, ready or as_pdf(found.file, Path(folder)), threads)
            return f"read {file_hash[:10]} {said} {time.monotonic() - start:.0f}s"
        with tempfile.TemporaryDirectory() as folder:
            paper = read_pdf(ready or as_pdf(found.file, Path(folder)), threads=threads)
        pieces, share = keep_lost_text(cut(paper.blocks), {page.n: page.text for page in paper.pages})
        if not pieces:  # saved like this it would count as read, and nobody would ever miss it
            return f"FAILED {file_hash[:10]} no words came out of its {len(paper.pages)} pages; problems {list(paper.problems)[:3]}"
        with con.transaction():  # a new reading without its search entries would take the paper out of the search
            save.save_reading(con, file_hash, paper.pages, pieces)
            carried = carry.carry(con, file_hash)
    low = [n for n, kept in share.items() if kept < 0.85]
    kinds = {how: sum(p.how == how for p in paper.pages) for how in ("text", "font_fixed", "scan_read", "not_read")}
    return (f"read {file_hash[:10]} pages {len(paper.pages)} {({k: v for k, v in kinds.items() if v})} pieces {len(pieces)} "
            f"tables {sum(p.kind == 'table' for p in pieces)} pages kept whole {low[:12]} problems {list(paper.problems)[:3]} {carried} "
            f"{time.monotonic() - start:.0f}s")


def _mine(con: Any, file_hash: str) -> bool:
    """One paper is read once, also when two queues or two states name it. The claim ends with the connection, so a reader that dies holds nothing."""
    return con.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", (file_hash,)).fetchone()[0]


def _give_back() -> None:
    """After a long paper Python keeps gigabytes it no longer uses. Many waiting readers would fill the computer with nothing."""
    gc.collect()
    if sys.platform == "linux":
        ctypes.CDLL("libc.so.6").malloc_trim(0)


def _guarded(job: tuple) -> str:
    try:
        return _read_one(job)
    except Exception as problem:  # one bad paper must not stop the others; the line in the log names it
        log.exception("paper failed")
        return f"FAILED {job[2].fingerprint[:10]} {type(problem).__name__}: {str(problem)[:200]}"
    finally:
        _give_back()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("states", nargs="+")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--again", action="store_true")
    parser.add_argument("--lost-pages", action="store_true", help="only the pages that could not be read before; the rest of the reading stays as it is")
    parser.add_argument("--small-first", action="store_true", help="many papers soon, the long ones at the end")
    parser.add_argument("--as-listed", action="store_true", help="in the order of --only")
    parser.add_argument("--only", nargs="*", default=[], help="beginnings of fingerprints")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    settings, vault = Settings.from_env(), Path(os.environ["FORGE_PAPERS_DIR"])
    extra = [Path(p) for p in os.environ.get("FORGE_PAPERS_MORE", "").split(":") if p]
    held = files_of((vault, *extra))
    jobs = [(settings, args.database, found, args.threads, args.again, args.lost_pages) for state in args.states for found in papers(vault, state, held=held)
            if not args.only or found.fingerprint.startswith(tuple(args.only))]
    jobs.sort(key=lambda job: job[2].file.stat().st_size * (1 if args.small_first else -1))
    if args.as_listed:
        place = {start: n for n, start in reversed(list(enumerate(args.only)))}
        jobs.sort(key=lambda job: min(place[start] for start in args.only if job[2].fingerprint.startswith(start)))
    failed = 0
    # Reading needs only the processor, but the layout library still opens a graphics card it can see. On a shared computer
    # start this in a service without that device (systemd: PrivateDevices=yes); hiding it by a setting is not enough.
    with ProcessPoolExecutor(args.workers, mp_context=mp.get_context("spawn")) as pool:
        waiting = {pool.submit(_guarded, job): job for job in jobs}
        try:
            for done in as_completed(waiting):
                line = done.result()
                failed += line.startswith("FAILED")
                print(line, flush=True)
        except BrokenProcessPool:
            print("STOPPED: a reading process was ended from outside. Start again; papers that are done are skipped.", flush=True)
            return 2
    print(f"DONE {len(jobs)} papers, {failed} failed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

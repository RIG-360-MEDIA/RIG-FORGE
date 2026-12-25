"""The half beside the drive for scanned pages: make each page that waits small, and send it to the computer that can read it.

python scans_there.py < jobs.jsonl | (to the reading computer) python -m forge_memory.office.scans take <firm database> --done done.jsonl
One job per line: [fingerprint, server, path, bytes, [page numbers]]. A file whose own bytes are smaller than its pages as pictures is sent whole and unchanged.
It writes nothing to the disk. It can be stopped: the jobs are made again from the database, which knows what is done. It needs only pypdfium2 and Pillow,
so it can run alone beside the drive. It tells counts on the error stream, never names.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import multiprocessing as mp
import os
import struct
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import BinaryIO

try:
    from .limits import room
except ImportError:  # run as a program from a folder that holds limits.py beside this file
    from limits import room

DPI, LONGEST, QUALITY = 300, 5000, 40  # a smaller picture or a lower quality loses words; measured on office pages
PAGE_BYTES = 137_000  # what one page costs as a picture, measured
MOST_FILE = 300 << 20
SOUND_FILE = 1 << 30  # films are large; only their sound travels on
SURE = 30  # of 100: words the page reader itself doubts more than this are left out
GOOD = 60  # a page whose middle mark is below this was read badly
FIRST_DPI = 200  # the quick first reading; it finds as many sure words as 300 on office pages, at two thirds of the time
FILE_SECONDS = 900
LOCAL = ("127.0.0.1", "localhost", "::1")


def write_frame(out: BinaryIO, head: dict, blobs: list[bytes]) -> None:
    said = json.dumps({**head, "sizes": [len(blob) for blob in blobs]}).encode()
    out.write(struct.pack(">I", len(said)) + said)
    for blob in blobs:
        out.write(blob)
    out.flush()


def read_frame(source: BinaryIO) -> tuple[dict, list[bytes]] | None:
    """None at the end. A stream that is cut off raises EOFError."""
    start = source.read(4)
    if not start:
        return None
    head = json.loads(_exactly(source, struct.unpack(">I", start)[0] if len(start) == 4 else -1))
    return head, [_exactly(source, size) for size in head["sizes"]]


def _exactly(source: BinaryIO, size: int) -> bytes:
    data = source.read(size) if size >= 0 else b""
    if size < 0 or len(data) != size:
        raise EOFError("the stream is cut off")
    return data


def pictures(data: bytes, pages: list[int]) -> list[bytes]:
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(data)
    try:
        made = []
        for n in pages:
            page = doc[n - 1]
            wide, high = page.get_size()
            picture = page.render(scale=min(DPI / 72, LONGEST / max(wide, high)), grayscale=True).to_pil().convert("L")
            made.append(small_picture(picture))
            page.close()
        return made
    finally:
        doc.close()


def words_of(tsv: str) -> tuple[str, float, int]:
    """(the text, middle of the reader's marks, how many words it is sure of)"""
    lines: dict[tuple[str, str, str], list[str]] = {}
    marks: list[float] = []
    for row in tsv.splitlines()[1:]:
        cells = row.split("\t")
        if len(cells) != 12 or not cells[11].strip():
            continue
        mark = float(cells[10])
        marks.append(mark)
        if mark >= SURE:
            lines.setdefault((cells[2], cells[3], cells[4]), []).append(cells[11])
    out, last = [], None
    for (block, part, _), words in lines.items():
        if last is not None and last != (block, part):
            out.append("")
        out.append(" ".join(words))
        last = (block, part)
    return "\n".join(out), sorted(marks)[len(marks) // 2] if marks else 0.0, sum(mark >= GOOD for mark in marks)


def _tesseract(png: bytes, dpi: int, languages: str, layout: str) -> tuple[str, float, int]:
    program = os.environ.get("FORGE_TESSERACT", "tesseract")
    got = subprocess.run([program, "stdin", "stdout", "-l", languages, "--oem", "1", "--psm", layout, "--dpi", str(dpi), "tsv"],
                         input=png, capture_output=True, timeout=600, env={**os.environ, "OMP_THREAD_LIMIT": "1"}, check=True)
    return words_of(got.stdout.decode("utf8", "replace"))


def is_weak(found: tuple[str, float, int]) -> bool:
    return found[1] < GOOD


# (dots per inch, languages, how the page is looked at): one quick look beside the drive, two more for a page that was read badly
QUICK = (FIRST_DPI, "eng", "3")
AGAIN = ((DPI, "eng", "1"), (FIRST_DPI, "hin+eng", "3"))  # larger and turned if need be; then with Hindi

Found = tuple[str, float, int]


def read_many(draw: Callable[[int, int], bytes], pages: list[int], pool: ThreadPoolExecutor, looks: Sequence[tuple[int, str, str]],
              found: dict[int, Found] | None = None) -> dict[int, Found]:
    """What the page reader saw, by page; a page it could not read is left out. draw(page, dots per inch) is called only from this thread.
    Each further look is only at pages that are still read badly, and counts only when it is sure of more words."""
    found = dict(found or {})
    for dpi, languages, layout in looks:
        for at in range(0, len(pages), 6):  # a few pictures in memory at a time
            waiting = {}
            for n in pages[at:at + 6]:
                if n in found and not is_weak(found[n]):
                    continue
                try:
                    waiting[n] = pool.submit(_tesseract, draw(n, dpi), dpi, languages, layout)
                except Exception:  # noqa: BLE001  one bad page does not cost the others
                    continue
            for n, future in waiting.items():
                if future.exception() is None and (n not in found or future.result()[2] > found[n][2]):
                    found[n] = future.result()
    return found


def small_picture(picture: object) -> bytes:
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=QUALITY)
    return out.getvalue()


def read_here(data: bytes, pages: list[int], pool: ThreadPoolExecutor) -> tuple[dict, list[bytes]]:
    """Read once on this computer. Words travel; a page that was read badly also travels as a small picture, for the other computer to look again."""
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(data)

    def draw_picture(n: int, dpi: int) -> object:
        page = doc[n - 1]
        wide, high = page.get_size()
        picture = page.render(scale=min(dpi / 72, LONGEST * dpi / DPI / max(wide, high)), grayscale=True).to_pil().convert("L")
        page.close()
        return picture

    def draw(n: int, dpi: int) -> bytes:
        out = io.BytesIO()
        draw_picture(n, dpi).save(out, "PNG", compress_level=1)
        return out.getvalue()

    try:
        found = read_many(draw, pages, pool, (QUICK,))
        weak, pictures_of_weak = [], []
        for n in pages:
            if n not in found or is_weak(found[n]):
                try:
                    pictures_of_weak.append(small_picture(draw_picture(n, DPI)))
                    weak.append(n)
                except Exception:  # noqa: BLE001
                    continue
        said = json.dumps([found.get(n) for n in pages]).encode()
        return {"weak": weak}, [said, *pictures_of_weak]
    finally:
        doc.close()


def prepare(job: list, connector: str, read: ThreadPoolExecutor | None = None) -> tuple[dict, list[bytes]]:
    """One file of the drive: (what it is, what travels)."""
    file_hash, server, path, size, pages = job
    head = {"hash": file_hash, "pages": pages}
    most = SOUND_FILE if pages == "sound" else MOST_FILE
    if size > most:
        return {**head, "how": "failed", "why": "too large"}, []
    try:
        question = urllib.parse.urlencode({"server": server, "path": path})
        with room(size), urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"{connector}/download?{question}", timeout=300) as answer:
            data = answer.read(most + 1)
        if len(data) > most:
            return {**head, "how": "failed", "why": "too large"}, []
        # a film that was never opened is known by a mark of its name, size and date, not of what is in it: its size is what can be checked
        if not (len(data) == size if pages == "sound" else hashlib.sha256(data).hexdigest() == file_hash):
            return {**head, "how": "failed", "why": "changed since it was listed"}, []
        if pages == "sound":
            from forge_memory.office.speech import take_sound  # beside the drive the package stands next to this file

            return {**head, "pages": [], "how": "sound"}, [take_sound(data)]
        if pages == "draw":
            from forge_memory.office.drawings import look

            return {**head, "pages": [], "how": "draw"}, [json.dumps(look(path.rsplit(".", 1)[-1].lower(), data)).encode()]
        if not pages:  # an old office paper: small, so it travels whole and is opened over there
            return {**head, "how": "file"}, [data]
        if read:
            more, blobs = read_here(data, pages, read)
            return {**head, **more, "how": "texts"}, blobs
        if len(data) <= PAGE_BYTES * len(pages):
            return {**head, "how": "pdf"}, [data]
        return {**head, "how": "pictures"}, pictures(data, pages)
    except Exception as problem:  # noqa: BLE001  one file must not end the run; only the kind of the problem is told
        return {**head, "how": "failed", "why": type(problem).__name__}, []


def _all(jobs: list, connector: str, workers: int) -> Iterator[tuple[dict, list[bytes]]]:
    """A few files at a time, so that a slow line never fills the memory. A file that hangs or kills its process costs only itself and its neighbours."""
    make = lambda: mp.get_context("spawn").Pool(workers, maxtasksperchild=200)  # noqa: E731
    pool = make()
    try:
        for at in range(0, len(jobs), workers):
            waiting = [(job, pool.apply_async(prepare, (job, connector))) for job in jobs[at:at + workers]]
            broken = False
            for job, result in waiting:
                try:
                    yield result.get(FILE_SECONDS if not broken else 1)
                except mp.TimeoutError:
                    broken = True
                    yield {"hash": job[0], "pages": job[4], "how": "failed", "why": "took too long"}, []
            if broken:
                pool.terminate()
                pool = make()
    finally:
        pool.terminate()


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="scans_there", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--connector", default="http://127.0.0.1:8787")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--cores", type=int, default=3, help="all that run at once share these many processors")
    parser.add_argument("--read", action="store_true", help="read the pages here and send only their words; the page reader is in FORGE_TESSERACT")
    args = parser.parse_args(words)
    if urllib.parse.urlsplit(args.connector).hostname not in LOCAL:
        print("the connector must be on this computer", file=sys.stderr)
        return 2
    if hasattr(os, "nice"):
        os.nice(19)
    if hasattr(os, "sched_setaffinity"):  # several of these may run for their separate lines; together they keep to the same few processors
        os.sched_setaffinity(0, sorted(os.sched_getaffinity(0))[-args.cores:])
    jobs = [json.loads(line) for line in sys.stdin if line.strip()]
    start, files, sent, failed = time.monotonic(), 0, 0, 0
    if args.read:  # files one after another, their pages side by side
        readers = ThreadPoolExecutor(args.workers)
        made = (prepare(job, args.connector, readers) for job in jobs)
    else:
        made = _all(jobs, args.connector, args.workers)
    for head, blobs in made:
        write_frame(sys.stdout.buffer, head, blobs)
        files, sent, failed = files + 1, sent + sum(map(len, blobs)), failed + (head["how"] == "failed")
        if files % 100 == 0:
            print(f"{files} of {len(jobs)} files, {sent / 1e6:.0f} MB sent, {failed} failed, {(time.monotonic() - start) / 60:.0f} minutes", file=sys.stderr, flush=True)
    write_frame(sys.stdout.buffer, {"end": files}, [])
    print(f"SENT {files} files, {sent / 1e6:.0f} MB, {failed} failed", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

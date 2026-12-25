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
from collections.abc import Iterator
from typing import BinaryIO

DPI, LONGEST, QUALITY = 300, 5000, 40  # a smaller picture or a lower quality loses words; measured on office pages
PAGE_BYTES = 137_000  # what one page costs as a picture, measured
MOST_FILE = 300 << 20
SURE = 30  # of 100: words the page reader itself doubts more than this are left out
HINDI_BELOW = 60  # middle mark of an English reading below which the page is read again with Hindi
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
            out = io.BytesIO()
            picture.save(out, "WEBP", quality=QUALITY)
            made.append(out.getvalue())
            page.close()
        return made
    finally:
        doc.close()


def words_of(tsv: str) -> tuple[str, float]:
    """(the text, how sure the reader was: middle of its marks)"""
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
    return "\n".join(out), sorted(marks)[len(marks) // 2] if marks else 0.0


def _tesseract(png: bytes, languages: str) -> tuple[str, float]:
    program = os.environ.get("FORGE_TESSERACT", "tesseract")
    got = subprocess.run([program, "stdin", "stdout", "-l", languages, "--oem", "1", "--psm", "1", "--dpi", str(DPI), "tsv"],
                         input=png, capture_output=True, timeout=600, env={**os.environ, "OMP_THREAD_LIMIT": "1"}, check=True)
    return words_of(got.stdout.decode("utf8", "replace"))


def page_words(png: bytes, hindi: bool) -> str:
    text, sure = _tesseract(png, "eng")
    if hindi and sure < HINDI_BELOW:
        both, again = _tesseract(png, "hin+eng")
        if again > sure:
            text = both
    return text


def read_here(data: bytes, pages: list[int]) -> list[str | None]:
    """The words of the pages, read on this computer: only the words travel, and no picture loses anything."""
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(data)
    try:
        found = []
        for n in pages:
            try:
                page = doc[n - 1]
                wide, high = page.get_size()
                out = io.BytesIO()
                page.render(scale=min(DPI / 72, LONGEST / max(wide, high)), grayscale=True).to_pil().save(out, "PNG", compress_level=1)
                page.close()
                found.append(page_words(out.getvalue(), True))
            except Exception:  # noqa: BLE001  one bad page does not cost the others
                found.append(None)
        return found
    finally:
        doc.close()


def prepare(job: list, connector: str, read: bool = False) -> tuple[dict, list[bytes]]:
    """One file of the drive: (what it is, what travels)."""
    file_hash, server, path, _, pages = job
    head = {"hash": file_hash, "pages": pages}
    try:
        question = urllib.parse.urlencode({"server": server, "path": path})
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"{connector}/download?{question}", timeout=300) as answer:
            data = answer.read(MOST_FILE + 1)
        if len(data) > MOST_FILE:
            return {**head, "how": "failed", "why": "too large"}, []
        if hashlib.sha256(data).hexdigest() != file_hash:
            return {**head, "how": "failed", "why": "changed since it was listed"}, []
        if not pages:  # an old office paper: small, so it travels whole and is opened over there
            return {**head, "how": "file"}, [data]
        if read:
            return {**head, "how": "texts"}, [json.dumps(read_here(data, pages)).encode()]
        if len(data) <= PAGE_BYTES * len(pages):
            return {**head, "how": "pdf"}, [data]
        return {**head, "how": "pictures"}, pictures(data, pages)
    except Exception as problem:  # noqa: BLE001  one file must not end the run; only the kind of the problem is told
        return {**head, "how": "failed", "why": type(problem).__name__}, []


def _all(jobs: list, connector: str, workers: int, read: bool = False) -> Iterator[tuple[dict, list[bytes]]]:
    """A few files at a time, so that a slow line never fills the memory. A file that hangs or kills its process costs only itself and its neighbours."""
    make = lambda: mp.get_context("spawn").Pool(workers, maxtasksperchild=200)  # noqa: E731
    pool = make()
    try:
        for at in range(0, len(jobs), workers):
            waiting = [(job, pool.apply_async(prepare, (job, connector, read))) for job in jobs[at:at + workers]]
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
    parser.add_argument("--read", action="store_true", help="read the pages here and send only their words; the page reader is in FORGE_TESSERACT")
    args = parser.parse_args(words)
    if urllib.parse.urlsplit(args.connector).hostname not in LOCAL:
        print("the connector must be on this computer", file=sys.stderr)
        return 2
    if hasattr(os, "nice"):
        os.nice(10)
    jobs = [json.loads(line) for line in sys.stdin if line.strip()]
    start, files, sent, failed = time.monotonic(), 0, 0, 0
    for head, blobs in _all(jobs, args.connector, args.workers, args.read):
        write_frame(sys.stdout.buffer, head, blobs)
        files, sent, failed = files + 1, sent + sum(map(len, blobs)), failed + (head["how"] == "failed")
        if files % 100 == 0:
            print(f"{files} of {len(jobs)} files, {sent / 1e6:.0f} MB sent, {failed} failed, {(time.monotonic() - start) / 60:.0f} minutes", file=sys.stderr, flush=True)
    write_frame(sys.stdout.buffer, {"end": files}, [])
    print(f"SENT {files} files, {sent / 1e6:.0f} MB, {failed} failed", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

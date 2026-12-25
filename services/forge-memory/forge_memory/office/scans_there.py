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
import sys
import time
import urllib.parse
import urllib.request
from collections.abc import Iterator
from typing import BinaryIO

DPI, LONGEST, QUALITY = 300, 5000, 40  # a smaller picture or a lower quality loses words; measured on office pages
PAGE_BYTES = 137_000  # what one page costs as a picture, measured
MOST_FILE = 300 << 20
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


def prepare(job: list, connector: str) -> tuple[dict, list[bytes]]:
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
    args = parser.parse_args(words)
    if urllib.parse.urlsplit(args.connector).hostname not in LOCAL:
        print("the connector must be on this computer", file=sys.stderr)
        return 2
    if hasattr(os, "nice"):
        os.nice(10)
    jobs = [json.loads(line) for line in sys.stdin if line.strip()]
    start, files, sent, failed = time.monotonic(), 0, 0, 0
    for head, blobs in _all(jobs, args.connector, args.workers):
        write_frame(sys.stdout.buffer, head, blobs)
        files, sent, failed = files + 1, sent + sum(map(len, blobs)), failed + (head["how"] == "failed")
        if files % 100 == 0:
            print(f"{files} of {len(jobs)} files, {sent / 1e6:.0f} MB sent, {failed} failed, {(time.monotonic() - start) / 60:.0f} minutes", file=sys.stderr, flush=True)
    write_frame(sys.stdout.buffer, {"end": files}, [])
    print(f"SENT {files} files, {sent / 1e6:.0f} MB, {failed} failed", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""The reading half for scanned pages of office files: says which pages wait, reads the pictures that come, and puts a fuller reading to use.

python -m forge_memory.office.scans jobs <firm database> --done done.jsonl [--pages 500] > jobs.jsonl
... | python scans_there.py | python -m forge_memory.office.scans take <firm database> --done done.jsonl
It can be stopped at any time and started again: the database knows which files have their new reading, and the list of done files keeps those that need no
second try. Rights belong to the item and are not touched: who may see the file may see its new words, and nobody else. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import subprocess
import sys
from collections import Counter, deque
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from threading import BoundedSemaphore
from typing import BinaryIO

import psycopg

from ..config import Settings, kind_of
from ..db import login
from ..read.save import language
from . import identity
from .listing import Entry
from .pieces import Piece, heading_of, pieces_of
from .readers import Page, Read
from .save import RECIPE, SAME_FILE
from .scans_there import DPI, LONGEST, read_frame
from .words import is_rubbish, tidy

READER, READER_VERSION = "office-scan", "1"
FIRST_READER = "office-fast"
SURE = 30  # of 100: words the reader itself doubts more than this are left out
HINDI_BELOW = 60  # middle doubt of an English reading below which the page is read again with Hindi


def places(loader: psycopg.Connection, hashes: list[str]) -> dict[str, str]:
    """Where each of these files lies now. A file that is gone from the drive, or whose entry was removed, has no place."""
    return dict(loader.execute(
        "SELECT v.hash, min(p.source_key) FROM item_version v JOIN item_place p ON p.item_id = v.item_id AND p.gone_at IS NULL "
        "JOIN source s ON s.id = p.source_id AND s.kind = 'office_drive' JOIN item i ON i.id = v.item_id AND i.deleted_at IS NULL "
        "WHERE v.hash = ANY(%s) AND v.id = (SELECT max(n.id) FROM item_version n WHERE n.item_id = v.item_id) GROUP BY v.hash", (hashes,)).fetchall())


def jobs(worker: psycopg.Connection, loader: psycopg.Connection, done: set[str], most_pages: int = 0) -> list[list]:
    """[fingerprint, server, path, bytes, pages] of every PDF with pages that wait. With a limit, a mixed sample: the same one every time."""
    rows = worker.execute(
        "SELECT o.hash, o.bytes, array_agg(g.n ORDER BY g.n) FROM reading r JOIN original o ON o.hash = r.hash "
        "JOIN page g ON g.reading_id = r.id AND g.how = 'not_read' WHERE r.live AND r.reader = %s AND o.media = 'pdf' "
        "GROUP BY o.hash, o.bytes ORDER BY md5(o.hash)", (FIRST_READER,)).fetchall()
    where = places(loader, [row[0] for row in rows])
    found, total = [], 0
    for file_hash, size, pages in rows:
        place = where.get(file_hash)
        if place is None or file_hash in done:
            continue
        if most_pages and total >= most_pages:
            break
        if most_pages and len(pages) > most_pages // 5:  # a trial takes many files, not one long one
            continue
        server, _, path = place.partition("/")
        found.append([file_hash, server, "/" + path, size, pages])
        total += len(pages)
    return found


def done_before(file: Path) -> set[str]:
    if not file.exists():
        return set()
    found = set()
    for line in file.read_text("utf8").splitlines():
        try:
            found.add(json.loads(line)["hash"])
        except (ValueError, KeyError):  # the last line of a run that was cut off
            continue
    return found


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


def read_picture(data: bytes, hindi: bool) -> str:
    from PIL import Image

    with Image.open(io.BytesIO(data)) as picture:
        out = io.BytesIO()
        picture.convert("L").save(out, "PNG", compress_level=1)
    text, sure = _tesseract(out.getvalue(), "eng")
    if hindi and sure < HINDI_BELOW:
        both, again = _tesseract(out.getvalue(), "hin+eng")
        if again > sure:
            text = both
    return "" if is_rubbish(text) else tidy(text)


def _pictures_of(data: bytes, pages: list[int]) -> Iterator[bytes]:
    """Pages of a file that came whole, drawn without loss."""
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(data)
    try:
        for n in pages:
            page = doc[n - 1]
            wide, high = page.get_size()
            out = io.BytesIO()
            page.render(scale=min(DPI / 72, LONGEST / max(wide, high)), grayscale=True).to_pil().save(out, "PNG", compress_level=1)
            page.close()
            yield out.getvalue()
    finally:
        doc.close()


class Taker:
    def __init__(self, worker: psycopg.Connection, loader: psycopg.Connection, done: Path) -> None:
        self.worker, self.loader, self.done = worker, loader, done
        worker.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING", RECIPE)
        self.recipe = worker.execute("SELECT id FROM recipe WHERE (step, name, version, settings_hash) = (%s, %s, %s, %s)", RECIPE).fetchone()[0]

    def note(self, file_hash: str, what: str) -> None:
        with os.fdopen(os.open(self.done, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "a", encoding="utf8") as handle:
            handle.write(json.dumps({"hash": file_hash, "what": what}) + "\n")

    def save(self, file_hash: str, texts: dict[int, str | None]) -> str:
        """texts: page number to its words; None where the page could not be read."""
        read = {n: text for n, text in texts.items() if text is not None}
        if not read:
            return "failed: no page read"
        whole, private = identity.look([read[n] for n in sorted(read)])
        if whole:
            return "identity paper"
        for at in private:
            del read[sorted(texts)[at] if len(read) == len(texts) else sorted(read)[at]]
        with self.worker.transaction():
            con = self.worker
            con.execute("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (SAME_FILE + 1, file_hash))
            old = con.execute("SELECT id, reader, pages_in_file FROM reading WHERE hash = %s AND live", (file_hash,)).fetchone()
            if old is None or old[1] != FIRST_READER:
                return "nothing new"
            entry = self._entry(file_hash)
            if entry is None:
                return "no longer in the list"
            reading = self._new_reading(file_hash, old[0], old[2], entry, read)
            con.execute("SELECT use_reading(%s)", (reading,))
            left = con.execute("SELECT count(*) FROM page WHERE reading_id = %s AND how = 'not_read'", (reading,)).fetchone()[0]
            con.execute("SELECT set_state(%s, %s, %s, %s)", (file_hash, "pdf", "partial" if left else "ok", "some pages are not read" if left else None))
        self.loader.execute("UPDATE item SET details = jsonb_set(details, '{waiting}', to_jsonb(%s::int)) WHERE type_id = 'office.file' AND id IN "
                            "(SELECT item_id FROM item_version WHERE hash = %s) AND details ? 'waiting'", (left, file_hash))
        return "read" if any(read.values()) else "read, no words"

    def _entry(self, file_hash: str) -> Entry | None:
        place = places(self.loader, [file_hash]).get(file_hash)
        if place is None:
            return None
        server, _, path = place.partition("/")
        return Entry(server, "/" + path, 0, 0)

    def _new_reading(self, file_hash: str, old: int, in_file: int, entry: Entry, read: dict[int, str]) -> int:
        """The old pages and pieces, with the pages that were just read in place of their pictures."""
        con = self.worker
        again = con.execute("SELECT coalesce(max(again) + 1, 0) FROM reading WHERE hash = %s AND reader = %s AND reader_version = %s",
                            (file_hash, READER, READER_VERSION)).fetchone()[0]
        new = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file, again) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                          (file_hash, READER, READER_VERSION, in_file, again)).fetchone()[0]
        for n, how in con.execute("SELECT n, how FROM page WHERE reading_id = %s ORDER BY n", (old,)).fetchall():
            if n in read:
                how = "scan_read" if read[n] else "text"
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, %s)", (new, n, how))
        fresh = [piece for piece in pieces_of(entry, Read("partly", tuple(Page(n, "layer", read[n]) for n in sorted(read)))) if piece.kind != "name"]
        kept = con.execute(
            "SELECT c.kind, c.heading, c.body, p.page, p.sheet, p.cell_range FROM piece c JOIN piece_place p ON p.piece_id = c.id "
            "WHERE c.reading_id = %s ORDER BY c.seq", (old,)).fetchall()
        kept = [row for row in kept if not (row[3] in read and read[row[3]]) and not (fresh and row[0] == "name")]
        heading = kept[0][1] if kept else heading_of(entry)
        pieces = [(Piece(kind, body, page, sheet, cells), head) for kind, head, body, page, sheet, cells in kept]
        pieces += [(piece, heading) for piece in fresh]
        pieces.sort(key=lambda both: both[0].page)
        for seq, (piece, head) in enumerate(pieces, 1):
            number = con.execute("INSERT INTO piece (reading_id, seq, kind, heading, body, lang) VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                                 (new, seq, piece.kind, head, piece.body, language(piece.body))).fetchone()[0]
            con.execute("INSERT INTO piece_place (piece_id, page, sheet, cell_range) VALUES (%s, %s, %s, %s)", (number, piece.page, piece.sheet, piece.cells))
            body = f"{head}\n{piece.body}"
            con.execute("INSERT INTO view (piece_id, kind, body, body_hash, lang, recipe_id) VALUES (%s, %s, %s, %s, %s, %s)",
                        (number, "table" if piece.kind == "table" else "text", body, hashlib.sha256(body.encode()).hexdigest(), language(piece.body), self.recipe))
        return new


def take(source: BinaryIO, taker: Taker, workers: int, hindi: bool = True, tell=print) -> Counter:
    """Pages are read side by side; files are saved in the order they came. The stream is read only as fast as the pages are."""
    counts, room = Counter(), BoundedSemaphore(workers * 3)
    waiting: deque[tuple[str, dict[int, Future]]] = deque()

    def finish(all_of_them: bool) -> None:
        while waiting and (all_of_them or all(future.done() for future in waiting[0][1].values())):
            file_hash, futures = waiting.popleft()
            texts = {n: None if future.exception() else future.result() for n, future in futures.items()}
            try:
                what = taker.save(file_hash, texts)
            except psycopg.OperationalError:
                raise
            except psycopg.Error as problem:
                what = f"failed: {type(problem).__name__}"
            counts["files", what] += 1
            counts["pages", what] += len(futures)
            if not what.startswith("failed"):
                taker.note(file_hash, what)
            if counts.total() and sum(n for (of, _), n in counts.items() if of == "files") % 100 == 0:
                tell(f"{sum(n for (of, _), n in counts.items() if of == 'files')} files, {sum(n for (of, _), n in counts.items() if of == 'pages')} pages")

    with ThreadPoolExecutor(workers) as pool:
        while frame := read_frame(source):
            head, blobs = frame
            if "end" in head:
                break
            if head["how"] == "failed":
                counts["files", f"not sent: {head['why']}"] += 1
                counts["pages", f"not sent: {head['why']}"] += len(head["pages"])
                if head["why"] != "URLError":
                    taker.note(head["hash"], head["why"])
                continue
            try:
                images = iter(blobs) if head["how"] == "pictures" else _pictures_of(blobs[0], head["pages"])
                futures = {}
                for n, image in zip(head["pages"], images, strict=True):
                    room.acquire()
                    futures[n] = pool.submit(read_picture, image, hindi)
                    futures[n].add_done_callback(lambda _: room.release())
                    finish(False)
            except Exception as problem:  # noqa: BLE001  a broken file must not end the run
                counts["files", f"failed: {type(problem).__name__}"] += 1
                continue
            waiting.append((head["hash"], futures))
            finish(False)
        finish(True)
    return counts


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="scans", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("jobs", "take"))
    parser.add_argument("database")
    parser.add_argument("--done", type=Path, required=True)
    parser.add_argument("--pages", type=int, default=0, help="jobs: a sample of about so many pages")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--no-hindi", action="store_true")
    args = parser.parse_args(words)
    if kind_of(args.database) != "firm":
        print("NOTHING DONE: office files are in a firm's own database")
        return 2
    settings = Settings.from_env()
    with login(settings, args.database, "loader", autocommit=True) as loader:
        with login(settings, args.database, "worker", autocommit=True) as worker:
            if args.step == "jobs":
                for job in jobs(worker, loader, done_before(args.done), args.pages):
                    print(json.dumps(job))
                return 0
            counts = take(sys.stdin.buffer, Taker(worker, loader, args.done), args.workers, not args.no_hindi, lambda line: print(line, flush=True))
    for (of, what), n in sorted(counts.items()):
        print(f"{of:6} {what}: {n}")
    bad = sum(n for (of, what), n in counts.items() if of == "files" and what.startswith(("failed", "not sent")))
    print(f"DONE {sum(n for (of, _), n in counts.items() if of == 'files')} files, {bad} with a problem")
    return 0


if __name__ == "__main__":
    sys.exit(main())

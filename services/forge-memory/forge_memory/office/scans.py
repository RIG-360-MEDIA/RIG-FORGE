"""The reading half for scanned pages of office files: says which pages wait, reads the pictures that come, and puts a fuller reading to use.

python -m forge_memory.office.scans jobs <firm database> --done done.jsonl [--pages 500] > jobs.jsonl
... | python scans_there.py | python -m forge_memory.office.scans take <firm database> --done done.jsonl
It can be stopped at any time and started again: the database knows which files have their new reading, and the list of done files keeps those that need no
second try. Rights belong to the item and are not touched: who may see the file may see its new words, and nobody else. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import json
import os
import re
import sys
from collections import Counter, deque
from collections.abc import Iterator, Set
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from threading import BoundedSemaphore
from typing import BinaryIO

import psycopg

from ..config import Settings, kind_of
from ..db import login
from ..read.save import language
from . import identity
from .child import Reader
from .drawings import said
from .limits import Limits
from .listing import SPARE, Entry
from .pieces import Piece, heading_of, pieces_of
from .read_there import without_identity
from .readers import Page, Read, from_plain
from .save import RECIPE, SAME_FILE
from .speech import Transcriber, reading_of, whisper
from .scans_there import AGAIN, DPI, LONGEST, QUICK, read_frame, read_many
from .words import is_rubbish, tidy

READER, READER_VERSION = "office-scan", "1"
OPENER = "office-open"
OLD = ("doc", "dot", "xls", "ppt", "pps", "ppsx", "rtf")
FIRST_READER = "office-fast"


def places(loader: psycopg.Connection, hashes: list[str]) -> dict[str, str]:
    """Where each of these files lies now. A file that is gone from the drive, or whose entry was removed, has no place."""
    return dict(loader.execute(
        "SELECT v.hash, min(p.source_key) FROM item_version v JOIN item_place p ON p.item_id = v.item_id AND p.gone_at IS NULL "
        "JOIN source s ON s.id = p.source_id AND s.kind = 'office_drive' JOIN item i ON i.id = v.item_id AND i.deleted_at IS NULL "
        "WHERE v.hash = ANY(%s) AND v.id = (SELECT max(n.id) FROM item_version n WHERE n.item_id = v.item_id) GROUP BY v.hash", (hashes,)).fetchall())


FIRST_WORK = re.compile(r"approv|sanction|\bnoc\b|permi|letter|\bform\b|application|tender|agreement|contract|\bboq\b|estimat|minutes|\bmom\b|report|submi|\bgfc\b|invoice|work.?order", re.I)
LAST_WORK = re.compile(r"catalog|brochure|price.?list|rate.?list|manual|handbook|standard|\bcodes?\b|\bnbc\b|librar|sample|reference|leaflet|data.?sheet", re.I)


def in_order(found: list[tuple[list, str, str]]) -> list[list]:
    """(job, place, date of the file): approvals, letters and forms of the projects that are alive first; catalogues and spare copies last."""
    project, newest = {}, {}
    for job, place, day in found:
        project[job[0]] = tuple(place.split("/")[:3])
        newest[project[job[0]]] = max(day, newest.get(project[job[0]], ""))

    def rank(place: str) -> int:
        path = place.replace("_", " ")
        return 3 if SPARE.search(path) else 2 if LAST_WORK.search(path) else 0 if FIRST_WORK.search(path) else 1

    by_date = sorted(found, key=lambda one: (newest[project[one[0][0]]], one[2], one[0][0]), reverse=True)
    return [job for job, place, _ in sorted(by_date, key=lambda one: rank(one[1]))]


def jobs(worker: psycopg.Connection, loader: psycopg.Connection, done: set[str], most_pages: int = 0) -> list[list]:
    """[fingerprint, server, path, bytes, pages] of every PDF with pages that wait. With a limit, a mixed sample: the same one every time."""
    rows = worker.execute(
        "SELECT o.hash, o.bytes, array_agg(g.n ORDER BY g.n) FROM reading r JOIN original o ON o.hash = r.hash "
        "JOIN page g ON g.reading_id = r.id AND g.how = 'not_read' WHERE r.live AND r.reader = %s AND o.media = 'pdf' "
        "GROUP BY o.hash, o.bytes ORDER BY md5(o.hash)", (FIRST_READER,)).fetchall()
    where = places(loader, [row[0] for row in rows])
    days = dict(loader.execute("SELECT v.hash, max(i.details->>'dated') FROM item_version v JOIN item i ON i.id = v.item_id WHERE v.hash = ANY(%s) GROUP BY v.hash",
                               (list(where),)).fetchall())
    found, total = [], 0
    for file_hash, size, pages in rows:  # one fingerprint, one job: the same file at two places is read once
        place = where.get(file_hash)
        if place is None or file_hash in done:
            continue
        if most_pages and total >= most_pages:
            break
        if most_pages and len(pages) > most_pages // 5:  # a trial takes many files, not one long one
            continue
        server, _, path = place.partition("/")
        found.append(([file_hash, server, "/" + path, size, pages], place, days.get(file_hash) or ""))
        total += len(pages)
    return in_order(found)


def old_jobs(worker: psycopg.Connection, loader: psycopg.Connection, done: set[str]) -> list[list]:
    """Old office papers that are known by their name only: [fingerprint, server, path, bytes, []]."""
    rows = worker.execute(
        "SELECT o.hash, o.bytes FROM reading r JOIN original o ON o.hash = r.hash WHERE r.live AND r.reader = %s AND o.media = ANY(%s) "
        "AND NOT EXISTS (SELECT 1 FROM piece c WHERE c.reading_id = r.id AND c.kind <> 'name') ORDER BY md5(o.hash)", (FIRST_READER, list(OLD))).fetchall()
    where = places(loader, [row[0] for row in rows])
    return [[file_hash, server, "/" + path, size, []] for file_hash, size in rows if file_hash in where and file_hash not in done
            for server, _, path in (where[file_hash].partition("/"),)]


def _append(file: Path, line: dict) -> None:
    with os.fdopen(os.open(file, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "a", encoding="utf8") as handle:
        handle.write(json.dumps(line) + "\n")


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


def read_picture(data: bytes, hindi: bool, before: list | None = None) -> str:
    """before: what was seen on this page beside the drive, so that it is only looked at again, not from the start."""
    from PIL import Image

    with Image.open(io.BytesIO(data)) as picture:
        whole = picture.convert("L")

    def draw(_: int, dpi: int) -> bytes:
        out = io.BytesIO()
        size = (whole.width * dpi // DPI, whole.height * dpi // DPI)
        (whole if dpi == DPI else whole.resize(size, Image.Resampling.LANCZOS)).save(out, "PNG", compress_level=1)
        return out.getvalue()

    looks = [look for look in (QUICK, *AGAIN) if hindi or "hin" not in look[1]]
    with ThreadPoolExecutor(1) as alone:
        found = read_many(draw, [1], alone, looks[1:] if before else looks, {1: tuple(before)} if before else None)
    if 1 not in found:
        raise RuntimeError("the page was not read")
    return clean(found[1][0])


def clean(text: str) -> str:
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
    over = (FIRST_READER,)  # the readings that newly read pages may take the place of

    def __init__(self, worker: psycopg.Connection, loader: psycopg.Connection, done: Path, texts: Path | None = None) -> None:
        self.worker, self.loader, self.done, self.texts = worker, loader, done, texts
        worker.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING", RECIPE)
        self.recipe = worker.execute("SELECT id FROM recipe WHERE (step, name, version, settings_hash) = (%s, %s, %s, %s)", RECIPE).fetchone()[0]

    def note(self, file_hash: str, what: str) -> None:
        _append(self.done, {"hash": file_hash, "what": what})

    def save(self, file_hash: str, texts: dict[int, str | None]) -> str:
        """texts: page number to its words; None where the page could not be read."""
        read = {n: text for n, text in texts.items() if text is not None}
        if not read:
            return "failed: no page read"
        order = sorted(read)
        whole, places_found = identity.look([read[n] for n in order])
        if whole:
            return "identity paper"
        private = {order[at] for at in places_found}
        read = {n: text for n, text in read.items() if n not in private}
        if self.texts is not None and read:  # only now: the words of an identity page are kept nowhere
            _append(self.texts, {"hash": file_hash, "texts": read})
        with self.worker.transaction():
            con = self.worker
            con.execute("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (SAME_FILE + 1, file_hash))
            old = con.execute("SELECT id, reader, pages_in_file FROM reading WHERE hash = %s AND live", (file_hash,)).fetchone()
            if old is None or old[1] not in self.over:
                return "nothing new"
            entry = self._entry(file_hash)
            if entry is None:
                return "no longer in the list"
            reading = self._new_reading(file_hash, old[0], old[2], entry, read, private)
            con.execute("SELECT use_reading(%s)", (reading,))
            left = con.execute("SELECT count(*) FROM page WHERE reading_id = %s AND how = 'not_read'", (reading,)).fetchone()[0]
            con.execute("SELECT set_state(%s, %s, %s, %s)", (file_hash, "pdf", "partial" if left else "ok", "some pages are not read" if left else None))
        self.loader.execute("UPDATE item SET details = jsonb_set(details, '{waiting}', to_jsonb(%s::int)) WHERE type_id = 'office.file' AND id IN "
                            "(SELECT item_id FROM item_version WHERE hash = %s) AND details ? 'waiting'", (left, file_hash))
        return "read" if any(read.values()) else "read, no words"

    def open(self, file_hash: str, data: bytes, opener: Reader) -> str:
        """An old office paper: what is inside takes the place of the bare name."""
        entry = self._entry(file_hash)
        if entry is None:
            return "no longer in the list"
        got = opener.ask(f"old:{entry.ending}", data)
        read = got if isinstance(got, Read) else from_plain(json.loads(got))
        read = without_identity(read)
        if read is None:
            return "identity paper"
        if not any(page.text for page in read.pages):
            return f"not opened: {read.state}"
        with self.worker.transaction():
            con = self.worker
            con.execute("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (SAME_FILE + 1, file_hash))
            old = con.execute("SELECT reader FROM reading WHERE hash = %s AND live", (file_hash,)).fetchone()
            if old is None or old[0] != FIRST_READER:
                return "nothing new"
            reading = self._reading(file_hash, OPENER, len(read.pages))
            for page in read.pages:
                con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, %s)", (reading, page.n, "text"))
            self._pieces(reading, [(piece, heading_of(entry)) for piece in pieces_of(entry, read)])
            con.execute("SELECT use_reading(%s)", (reading,))
            con.execute("SELECT set_state(%s, %s, %s, %s)", (file_hash, "old", "partial" if read.problems else "ok", "; ".join(read.problems)[:500] or None))
        return "opened"

    def heard(self, file_hash: str, read: Read) -> str:
        """What was said, beside what was known of the film before."""
        return self._added(file_hash, read, HEARD, "video", "heard")

    def drawn(self, file_hash: str, lines: list[str]) -> str:
        """Blocks, sheets and layers, beside the words that were found in the drawing before."""
        read = Read("ok", (Page(1, "typed", "\n".join(lines)[:200_000]),)) if lines else Read("name_only")
        return self._added(file_hash, read, DRAWN, "drawing", "counted")

    def _added(self, file_hash: str, read: Read, reader: str, media: str, said: str) -> str:
        read = without_identity(read)
        if read is None:
            return "identity paper"
        if not read.pages:
            return f"nothing {said}"
        with self.worker.transaction():
            con = self.worker
            con.execute("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (SAME_FILE + 1, file_hash))
            old = con.execute("SELECT id, reader, pages_in_file FROM reading WHERE hash = %s AND live", (file_hash,)).fetchone()
            entry = self._entry(file_hash)
            if old is None or old[1] not in (FIRST_READER, reader) or entry is None:
                return "nothing new"
            reading = self._reading(file_hash, reader, len(read.pages))
            for n in range(1, len(read.pages) + 1):
                con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, %s)", (reading, n, "text"))
            before = [] if old[1] == reader == HEARD else con.execute("SELECT c.kind, c.heading, c.body, p.page, p.sheet, p.cell_range FROM piece c JOIN piece_place p ON p.piece_id = c.id "
                                 "WHERE c.reading_id = %s AND c.kind <> 'name' ORDER BY c.seq", (old[0],)).fetchall()
            pieces = [(Piece(kind, body, page, sheet, cells), head) for kind, head, body, page, sheet, cells in before]
            pieces += [(piece, heading_of(entry)) for piece in pieces_of(entry, read)]
            self._pieces(reading, pieces)
            con.execute("SELECT use_reading(%s)", (reading,))
            con.execute("SELECT set_state(%s, %s, %s, %s)", (file_hash, media, "ok", None))
        return said

    def _entry(self, file_hash: str) -> Entry | None:
        place = places(self.loader, [file_hash]).get(file_hash)
        if place is None:
            return None
        server, _, path = place.partition("/")
        return Entry(server, "/" + path, 0, 0)

    def _reading(self, file_hash: str, reader: str, in_file: int) -> int:
        again = self.worker.execute("SELECT coalesce(max(again) + 1, 0) FROM reading WHERE hash = %s AND reader = %s AND reader_version = %s",
                                    (file_hash, reader, READER_VERSION)).fetchone()[0]
        return self.worker.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file, again) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                                   (file_hash, reader, READER_VERSION, in_file, again)).fetchone()[0]

    def _pieces(self, new: int, pieces: list[tuple[Piece, str]]) -> None:
        con = self.worker
        for seq, (piece, head) in enumerate(pieces, 1):
            number = con.execute("INSERT INTO piece (reading_id, seq, kind, heading, body, lang) VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                                 (new, seq, piece.kind, head, piece.body, language(piece.body))).fetchone()[0]
            con.execute("INSERT INTO piece_place (piece_id, page, sheet, cell_range) VALUES (%s, %s, %s, %s)", (number, piece.page, piece.sheet, piece.cells))
            body = f"{head}\n{piece.body}"
            con.execute("INSERT INTO view (piece_id, kind, body, body_hash, lang, recipe_id) VALUES (%s, %s, %s, %s, %s, %s)",
                        (number, "table" if piece.kind == "table" else "text", body, hashlib.sha256(body.encode()).hexdigest(), language(piece.body), self.recipe))

    def _new_reading(self, file_hash: str, old: int, in_file: int, entry: Entry, read: dict[int, str], private: Set[int] = frozenset()) -> int:
        """The old pages and pieces, with the pages that were just read in place of their pictures. Identity pages lose what an earlier reading held of them."""
        con = self.worker
        new = self._reading(file_hash, READER, in_file)
        for n, how in con.execute("SELECT n, how FROM page WHERE reading_id = %s ORDER BY n", (old,)).fetchall():
            if n in read:
                how = "scan_read" if read[n] else "text"
            elif n in private:
                how = "not_read"
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, %s)", (new, n, how))
        fresh = [piece for piece in pieces_of(entry, Read("partly", tuple(Page(n, "layer", read[n]) for n in sorted(read)))) if piece.kind != "name"]
        kept = con.execute(
            "SELECT c.kind, c.heading, c.body, p.page, p.sheet, p.cell_range FROM piece c JOIN piece_place p ON p.piece_id = c.id "
            "WHERE c.reading_id = %s ORDER BY c.seq", (old,)).fetchall()
        kept = [row for row in kept if not (row[3] in private and row[0] != "name") and not (row[3] in read and read[row[3]]) and not (fresh and row[0] == "name")]
        heading = kept[0][1] if kept else heading_of(entry)
        pieces = [(Piece(kind, body, page, sheet, cells), head) for kind, head, body, page, sheet, cells in kept]
        pieces += [(piece, heading) for piece in fresh]
        pieces.sort(key=lambda both: both[0].page)
        self._pieces(new, pieces)
        return new


def apply(texts: Path, taker: Taker, better: bool = False) -> Counter:
    """Words that were read before, into a database that does not have them yet."""
    counts = Counter()
    if better:  # words of a better reader may take the place of ours; a page it saw nothing on keeps what was read
        taker.over = (FIRST_READER, READER)
    for line in texts.read_text("utf8").splitlines():
        try:
            one = json.loads(line)
            found = {int(n): text for n, text in one["texts"].items()}
            what = taker.save(one["hash"], {n: text for n, text in found.items() if text or not better})
        except (ValueError, KeyError):
            continue
        counts["files", what] += 1
    return counts


SOUNDS = ("mp4", "mov", "avi", "mkv", "wmv", "m4v", "3gp", "mts", "mp3", "wav", "m4a", "aac", "ogg", "opus", "amr")
HEARD, DRAWN = "office-speech", "office-draw"


def sound_jobs(worker: psycopg.Connection, loader: psycopg.Connection, done: set[str]) -> list[list]:
    """Films and recordings not yet listened to: [fingerprint, server, path, bytes, "sound"], the small ones first."""
    return sorted(_whole_jobs(worker, loader, done, SOUNDS, "sound"), key=lambda job: job[3])


def draw_jobs(worker: psycopg.Connection, loader: psycopg.Connection, done: set[str]) -> list[list]:
    """Drawings whose blocks and sheets were not counted yet: [fingerprint, server, path, bytes, "draw"]."""
    return _whole_jobs(worker, loader, done, ("dwg", "dxf"), "draw")


def _whole_jobs(worker: psycopg.Connection, loader: psycopg.Connection, done: set[str], media: tuple[str, ...], what: str) -> list[list]:
    rows = worker.execute("SELECT o.hash, o.bytes FROM reading r JOIN original o ON o.hash = r.hash WHERE r.live AND r.reader = %s AND o.media = ANY(%s) "
                          "ORDER BY md5(o.hash)", (FIRST_READER, list(media))).fetchall()
    where = places(loader, [row[0] for row in rows])
    return [[file_hash, server, "/" + path, size, what] for file_hash, size in rows if file_hash in where and file_hash not in done
            for server, _, path in (where[file_hash].partition("/"),)]


def take(source: BinaryIO, taker: Taker, workers: int, hindi: bool = True, tell=print, listen: Transcriber | None = None) -> Counter:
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

    with ThreadPoolExecutor(workers) as pool, contextlib.closing(Reader(Limits())) as opener:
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
            if head["how"] == "sound":
                if listen is None:
                    counts["files", "failed: no speech model was given"] += 1
                    continue
                try:
                    what = taker.heard(head["hash"], reading_of(listen(blobs[0])))
                except psycopg.OperationalError:
                    raise
                except Exception as problem:  # noqa: BLE001  one film must not end the run
                    what = f"failed: {type(problem).__name__}"
                counts["files", what] += 1
                if not what.startswith("failed"):
                    taker.note(head["hash"], what)
                continue
            if head["how"] == "draw":
                try:
                    what = taker.drawn(head["hash"], said(json.loads(blobs[0])))
                except psycopg.OperationalError:
                    raise
                except (psycopg.Error, ValueError, KeyError, TypeError) as problem:
                    what = f"failed: {type(problem).__name__}"
                counts["files", what] += 1
                if not what.startswith("failed"):
                    taker.note(head["hash"], what)
                    if taker.texts is not None:
                        _append(taker.texts, {"hash": head["hash"], "drawing": json.loads(blobs[0])})
                continue
            if head["how"] == "file":
                try:
                    what = taker.open(head["hash"], blobs[0], opener)
                except psycopg.OperationalError:
                    raise
                except psycopg.Error as problem:
                    what = f"failed: {type(problem).__name__}"
                counts["files", what] += 1
                if not what.startswith("failed"):
                    taker.note(head["hash"], what)
                continue
            try:
                futures = {}
                if head["how"] == "texts":
                    pictures = dict(zip(head["weak"], blobs[1:], strict=True))
                    for n, seen in zip(head["pages"], json.loads(blobs[0]), strict=True):
                        if n in pictures:
                            room.acquire()
                            futures[n] = pool.submit(read_picture, pictures[n], hindi, seen)
                            futures[n].add_done_callback(lambda _: room.release())
                            finish(False)
                        else:
                            futures[n] = Future()
                            futures[n].set_result(None if seen is None else clean(seen[0]))
                else:
                    images = iter(blobs) if head["how"] == "pictures" else _pictures_of(blobs[0], head["pages"])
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
    parser.add_argument("step", choices=("jobs", "old", "sound", "draw", "take", "apply"))
    parser.add_argument("database")
    parser.add_argument("--done", type=Path, required=True)
    parser.add_argument("--pages", type=int, default=0, help="jobs: a sample of about so many pages")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--speech-model", help="take: the folder of the speech model, when sound comes")
    parser.add_argument("--better", action="store_true", help="apply: the words come from a better reader and replace what we read")
    parser.add_argument("--no-hindi", action="store_true")
    parser.add_argument("--texts", type=Path, help="take: also keep the words here; apply: the words to put in")
    args = parser.parse_args(words)
    if kind_of(args.database) != "firm":
        print("NOTHING DONE: office files are in a firm's own database")
        return 2
    settings = Settings.from_env()
    with login(settings, args.database, "loader", autocommit=True) as loader:
        with login(settings, args.database, "worker", autocommit=True) as worker:
            if args.step in ("sound", "draw"):
                for job in (sound_jobs if args.step == "sound" else draw_jobs)(worker, loader, done_before(args.done)):
                    print(json.dumps(job))
                return 0
            if args.step in ("jobs", "old"):
                done = done_before(args.done)
                for job in jobs(worker, loader, done, args.pages) if args.step == "jobs" else old_jobs(worker, loader, done):
                    print(json.dumps(job))
                return 0
            if args.step == "apply":
                counts = apply(args.texts, Taker(worker, loader, args.done), args.better)
            else:
                counts = take(sys.stdin.buffer, Taker(worker, loader, args.done, args.texts), args.workers, not args.no_hindi, lambda line: print(line, flush=True),
                              whisper(args.speech_model) if args.speech_model else None)
    for (of, what), n in sorted(counts.items()):
        print(f"{of:6} {what}: {n}")
    bad = sum(n for (of, what), n in counts.items() if of == "files" and what.startswith(("failed", "not sent")))
    print(f"DONE {sum(n for (of, _), n in counts.items() if of == 'files')} files, {bad} with a problem")
    return 0


if __name__ == "__main__":
    sys.exit(main())

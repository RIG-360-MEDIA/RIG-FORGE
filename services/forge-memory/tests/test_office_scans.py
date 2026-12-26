"""Scanned pages of office files: they travel small, are read, and the new words keep the rights of the file."""

from __future__ import annotations

import io
import json
import os
import shutil
from concurrent.futures import ThreadPoolExecutor

import pytest

pytest.importorskip("forge_ingest")
pytest.importorskip("qdrant_client")

import pypdfium2 as pdfium  # noqa: E402
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from forge_memory.db import login  # noqa: E402
from forge_memory.office import limits, read_there, scans, scans_there  # noqa: E402
from test_office_load import Loader, one  # noqa: E402,F401

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
needs_reader = pytest.mark.skipif(not (os.environ.get("FORGE_TESSERACT") or shutil.which("tesseract")), reason="no page reader on this computer")


def scan(*pages: str, noise: bool = False) -> bytes:
    """A PDF whose pages are pictures of text, as a scanner makes them."""
    made = []
    for text in pages:
        image = Image.effect_noise((1654, 2339), 100).point(lambda v: 200 + v // 5) if noise else Image.new("L", (1654, 2339), 255)
        ImageDraw.Draw(image).multiline_text((150, 200), text, fill=0, font=ImageFont.truetype(FONT, 48), spacing=30)
        made.append(image)
    out = io.BytesIO()
    made[0].save(out, "PDF", resolution=200, save_all=True, append_images=made[1:])
    return out.getvalue()


def test_a_frame_comes_as_it_went_and_a_cut_stream_is_said() -> None:
    stream = io.BytesIO()
    scans_there.write_frame(stream, {"hash": "a"}, [b"one", b"three"])
    whole = stream.getvalue()
    head, blobs = scans_there.read_frame(io.BytesIO(whole))
    assert head["hash"] == "a" and blobs == [b"one", b"three"]
    assert scans_there.read_frame(io.BytesIO(b"")) is None
    with pytest.raises(EOFError):
        scans_there.read_frame(io.BytesIO(whole[:-2]))


def test_the_smaller_form_travels(one: Loader) -> None:
    small = scan("TERRACE SLAB")
    big = scan("TERRACE SLAB", noise=True)
    for name, data, how in (("small", small, "pdf"), ("big", big, "pictures")):
        assert (len(data) <= scans_there.PAGE_BYTES) == (how == "pdf")
        one.put(f"/work/{name}.pdf", data)
        one.files()
        head, blobs = scans_there.prepare([_hash(data), one.server, f"/work/{name}.pdf", len(data), [1]], one.drive.address)
        assert head["how"] == how and len(blobs) == 1
    head, blobs = scans_there.prepare(["0" * 64, one.server, "/work/small.pdf", len(small), [1]], one.drive.address)
    assert head["how"] == "failed" and "changed" in head["why"] and not blobs


def _hash(data: bytes) -> str:
    import hashlib

    return hashlib.sha256(data).hexdigest()


def run(one: Loader, tmp_path, pages: int = 0) -> scans.Counter:
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        stream = io.BytesIO()
        jobs = scans.jobs(worker, loader, scans.done_before(tmp_path / "done.jsonl"), pages)
        for job in jobs:
            scans_there.write_frame(stream, *scans_there.prepare(job, one.drive.address))
        scans_there.write_frame(stream, {"end": len(jobs)}, [])
        stream.seek(0)
        return scans.take(stream, scans.Taker(worker, loader, tmp_path / "done.jsonl"), 2, tell=lambda _: None)


def hows(one: Loader, title: str) -> list[str]:
    return [row[0] for row in one.ask("SELECT g.how FROM item i JOIN item_version v ON v.item_id = i.id JOIN reading r ON r.hash = v.hash AND r.live "
                                      "JOIN page g ON g.reading_id = r.id WHERE i.title = %s ORDER BY g.n", title)]


def words(one: Loader, title: str) -> str:
    return " ".join(row[0] for row in one.ask("SELECT c.body FROM item i JOIN item_version v ON v.item_id = i.id JOIN reading r ON r.hash = v.hash AND r.live "
                                              "JOIN piece c ON c.reading_id = r.id WHERE i.title = %s ORDER BY c.seq", title))


@needs_reader
def test_a_waiting_page_is_read_with_the_same_rights_and_only_once(one: Loader, tmp_path) -> None:
    one.rules.append(("/closed", "nobody"))
    one.rules.append(("/partners", ["group:partners"]))
    one.put("/partners/minutes.pdf", scan("The waterproofing of the terrace\nis to be tested for three days"))
    one.put("/closed/pay.pdf", scan("Salaries of the partners"))
    one.both()
    assert hows(one, "minutes.pdf") == ["not_read"]
    counts = run(one, tmp_path)
    assert counts["files", "read"] == 1 and sum(n for (of, _), n in counts.items() if of == "files") == 1  # the closed file is no job
    assert hows(one, "minutes.pdf") == ["scan_read"]
    assert "waterproofing" in words(one, "minutes.pdf") and "Only the name" not in words(one, "minutes.pdf")
    assert one.who("minutes.pdf") == ["group:partners"]
    assert one.ask("SELECT details->>'waiting' FROM item WHERE title = 'minutes.pdf'") == [("0",)]
    before = one.counts()
    assert not run(one, tmp_path) and one.counts() == before


@needs_reader
def test_a_scanned_identity_paper_stores_no_words(one: Loader, tmp_path) -> None:
    one.put("/work/scan001.pdf", scan("GOVERNMENT OF INDIA\nAadhaar\n2345 6789 0124\nDate of Birth: 01/01/1990\nMALE"))
    one.both()
    counts = run(one, tmp_path)
    assert counts["files", "identity paper"] == 1
    assert "Aadhaar" not in words(one, "scan001.pdf") and hows(one, "scan001.pdf") == ["not_read"]
    assert not run(one, tmp_path)


@needs_reader
def test_pages_read_beside_the_drive_send_only_words(one: Loader, tmp_path) -> None:
    one.put("/work/notes.pdf", scan("Parapet height to be checked on site"))
    one.both()
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        stream = io.BytesIO()
        for job in scans.jobs(worker, loader, set()):
            head, blobs = scans_there.prepare(job, one.drive.address, ThreadPoolExecutor(2))
            assert head["how"] == "texts" and head["weak"] == [] and len(blobs) == 1 and len(blobs[0]) < 2000
            scans_there.write_frame(stream, head, blobs)
        stream.seek(0)
        counts = scans.take(stream, scans.Taker(worker, loader, tmp_path / "done.jsonl"), 2, tell=lambda _: None)
    assert counts["files", "read"] == 1 and "Parapet" in words(one, "notes.pdf")


def test_an_old_paper_known_by_name_is_opened_once(one: Loader, tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(read_there, "_kind", lambda job, data: job.entry.kind)  # as the reader of before did: by name only
    one.rules.append(("/partners", ["group:partners"]))
    one.put("/partners/old.rtf", b"not yet opened {\\rtf1}")
    one.put("/partners/note.rtf", b"{\\rtf1 Parapet height to be checked on site before the pour}")
    one.both()
    counts = run_old(one, tmp_path)
    assert counts["files", "opened"] == 1
    assert "Parapet" in words(one, "note.rtf") and one.who("note.rtf") == ["group:partners"]
    assert run_old(one, tmp_path)["files", "opened"] == 0


def run_old(one: Loader, tmp_path) -> scans.Counter:
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        stream = io.BytesIO()
        for job in scans.old_jobs(worker, loader, scans.done_before(tmp_path / "done.jsonl")):
            scans_there.write_frame(stream, *scans_there.prepare(job, one.drive.address))
        stream.seek(0)
        return scans.take(stream, scans.Taker(worker, loader, tmp_path / "done.jsonl"), 1, tell=lambda _: None)


def test_useful_papers_are_read_first() -> None:
    made = [([name], place, day) for name, place, day in (
        ("catalog", "s/Projects/Tower/Tile catalogue.pdf", "2026-01-01"), ("old", "s/Projects/Tower/old/letter.pdf", "2026-01-01"),
        ("sheet", "s/Projects/Tower/sheet.pdf", "2026-01-01"), ("noc", "s/Projects/Tower/fire NOC.pdf", "2025-01-01"),
        ("dead", "s/Projects/Shed/approval letter.pdf", "2019-01-01"))]
    assert [job[0] for job in scans.in_order(made)] == ["noc", "dead", "sheet", "catalog", "old"]


@needs_reader
def test_heard_words_are_found_with_their_moment_and_the_rights_of_the_film(one: Loader, tmp_path) -> None:
    one.rules.append(("/partners", ["group:partners"]))
    one.put("/partners/walk.pdf", b"stands in for a film")
    one.files()
    settings, database = one.firm.settings, one.firm.database
    assert one.read("--kinds", "pdf") in (0, 1) and one.load() == 0
    one.ask("UPDATE original SET media = 'mp4' WHERE place LIKE %s RETURNING hash", "%walk.pdf")
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        jobs = scans.sound_jobs(worker, loader, set())
        assert len(jobs) == 1 and jobs[0][4] == "sound"
        stream = io.BytesIO()
        scans_there.write_frame(stream, {"hash": jobs[0][0], "pages": [], "how": "sound"}, [b"sound"])
        stream.seek(0)
        counts = scans.take(stream, scans.Taker(worker, loader, tmp_path / "done.jsonl"), 1, tell=lambda _: None,
                            listen=lambda _: [(125.0, "Check the lift pit depth.")])
    assert counts["files", "heard"] == 1 and "[0:02:05] Check the lift pit depth." in words(one, "walk.pdf")
    assert one.who("walk.pdf") == ["group:partners"]
    assert one.ask("SELECT p.sheet FROM piece c JOIN piece_place p ON p.piece_id = c.id WHERE c.body LIKE %s", "%lift pit%") == [("0:02:00",)]


def test_counts_of_a_drawing_stand_beside_its_words(one: Loader, tmp_path) -> None:
    one.put("/work/plan.pdf", b"stands in for a drawing")
    one.files()
    assert one.read("--kinds", "pdf") in (0, 1) and one.load() == 0
    one.ask("UPDATE original SET media = 'dwg' WHERE place LIKE %s RETURNING hash", "%plan.pdf")
    found = {"blocks": {"DOOR_900": 4}, "unnamed": 0, "complete": True, "linked": [], "layers": ["A-WALL"], "units": "millimetres", "sheets": []}
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        jobs = scans.draw_jobs(worker, loader, set())
        assert len(jobs) == 1 and jobs[0][4] == "draw"
        stream = io.BytesIO()
        scans_there.write_frame(stream, {"hash": jobs[0][0], "pages": [], "how": "draw"}, [json.dumps(found).encode()])
        stream.seek(0)
        counts = scans.take(stream, scans.Taker(worker, loader, tmp_path / "done.jsonl"), 1, tell=lambda _: None)
    assert counts["files", "counted"] == 1 and "Doors placed as blocks: 4" in words(one, "plan.pdf")


def test_the_shared_disk_is_never_given_more_than_its_part() -> None:
    may, mb, gb = limits.may_ask, 1 << 20, 1 << 30
    assert may({}, 200 * mb, 17 * gb) and not may({}, 200 * mb, 16 * gb)
    assert may({}, 900 * mb, 20 * gb) and not may({"a": mb}, 900 * mb, 20 * gb) and not may({"a": 900 * mb}, mb, 20 * gb)
    assert may({"a": 300 * mb, "b": 300 * mb}, 300 * mb, 20 * gb)
    assert not may({k: 300 * mb for k in "abcde"}, 300 * mb, 20 * gb)


def test_a_place_in_the_book_is_given_back(tmp_path) -> None:
    pytest.importorskip("fcntl")
    book = str(tmp_path / "book.json")
    with limits.room(1000, book=book, free=lambda: 1 << 40):
        assert list(json.loads(open(book).read()).values()) == [1000]
    assert json.loads(open(book).read()) == {}


def test_a_better_reader_replaces_what_was_read_and_an_empty_page_keeps_it(one: Loader, tmp_path) -> None:
    one.put("/work/letter.pdf", b"stands in for a scan")
    one.files()
    assert one.read("--kinds", "pdf") in (0, 1) and one.load() == 0
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        file_hash = worker.execute("SELECT r.hash FROM reading r JOIN original o ON o.hash = r.hash WHERE r.live AND o.place LIKE %s", ("%letter.pdf",)).fetchone()[0]
        texts = tmp_path / "texts.jsonl"
        texts.write_text(json.dumps({"hash": file_hash, "texts": {"1": "plinth levl of the shed"}}) + "\n", "utf8")
        assert scans.apply(texts, scans.Taker(worker, loader, tmp_path / "done.jsonl"))["files", "read"] == 1
        texts.write_text(json.dumps({"hash": file_hash, "texts": {"1": "plinth level of the shed"}}) + "\n", "utf8")
        assert scans.apply(texts, scans.Taker(worker, loader, tmp_path / "done.jsonl"))["files", "nothing new"] == 1
        assert scans.apply(texts, scans.Taker(worker, loader, tmp_path / "done.jsonl"), better=True)["files", "read"] == 1
        texts.write_text(json.dumps({"hash": file_hash, "texts": {"1": ""}}) + "\n", "utf8")
        scans.apply(texts, scans.Taker(worker, loader, tmp_path / "done.jsonl"), better=True)
    assert "plinth level" in words(one, "letter.pdf") and "levl" not in words(one, "letter.pdf")


def test_every_identity_page_goes_and_every_other_page_stays(one: Loader, tmp_path) -> None:
    card = "GOVERNMENT OF INDIA\nAadhaar\n2345 6789 0124\nDate of Birth: 01/01/1990\nMALE"
    work = [f"Clause {n}: the shuttering of slab {n} is to be checked by the site engineer" for n in range(12)]
    pages = {n: card if n in (3, 6, 9) else work[n - 1] for n in range(1, 13)}
    one.put("/work/annexures.pdf", b"stands in for a long scan")
    one.files()
    assert one.read("--kinds", "pdf") in (0, 1) and one.load() == 0
    settings, database = one.firm.settings, one.firm.database
    with login(settings, database, "loader", autocommit=True) as loader, login(settings, database, "worker", autocommit=True) as worker:
        file_hash = worker.execute("SELECT r.hash FROM reading r JOIN original o ON o.hash = r.hash WHERE r.live AND o.place LIKE %s", ("%annexures.pdf",)).fetchone()[0]
        kept = tmp_path / "texts.jsonl"
        assert scans.Taker(worker, loader, tmp_path / "done.jsonl", kept).save(file_hash, dict(pages)) == "read"
    said = words(one, "annexures.pdf")
    assert "Aadhaar" not in said and "Aadhaar" not in kept.read_text("utf8")
    assert [n for n in range(12) if f"Clause {n}:" not in said] == [2, 5, 8]

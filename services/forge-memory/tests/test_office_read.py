"""The half beside the drive: each kind of file read with its pages, bad files that stop nothing, and packets that hold only what may be sent."""

from __future__ import annotations

import gzip
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import threading
import time
import zipfile
from datetime import datetime
from pathlib import Path

import pytest

pytest.importorskip("forge_ingest")
for name in ("pypdfium2", "docx", "openpyxl", "pptx"):
    pytest.importorskip(name)

import forge_ingest  # noqa: E402
import made_drive as made  # noqa: E402

from forge_memory.office import THERE, THERE_INGEST, read_there  # noqa: E402
from forge_memory.office.batch import BadLine, lines  # noqa: E402
from forge_memory.office.child import READY, Reader  # noqa: E402
from forge_memory.office.limits import Limits, Pause, free_memory, memory_of  # noqa: E402
from forge_memory.office.readers import Read, read_file  # noqa: E402

SMALL = Limits(seconds=20)


def read(kind: str, data: bytes, limits: Limits = SMALL) -> Read:
    return read_file(kind, data, limits)


def test_pdf_pages_keep_their_numbers_and_picture_pages_are_marked():
    got = read("pdf", made.pdf("The terrace slab is 150 mm thick.\nSecond line of page one.", None, "Page three speaks of the staircase and its width."))
    assert [(page.n, page.kind) for page in got.pages] == [(1, "typed"), (2, "picture"), (3, "typed")]
    assert got.state == "partly" and "150 mm thick.\nSecond line" in got.pages[0].text and "staircase" in got.pages[2].text and got.pages[1].text == ""


def test_an_empty_pdf_page_is_not_a_picture():
    got = read("pdf", made.pdf("Some words that stand on the first page.", ""))
    assert [page.kind for page in got.pages] == ["typed", "empty"] and got.state == "ok"


def test_a_pdf_page_whose_words_are_one_drawn_shape_waits_to_be_read():
    got = read("pdf", made.drawn_pdf())
    assert [page.kind for page in got.pages] == ["empty", "picture"], "the first page is blank, the second one is not"


def test_a_pdf_page_in_the_old_hindi_font_becomes_real_hindi():
    got = read("pdf", made.pdf("Hkou fuekZ.k ds fu;e vkSj vuqKk dh 'krsZa", font="KrutiDev010"))
    assert got.pages[0].kind == "fixed" and "भवन निर्माण के नियम और" in got.pages[0].text


def test_a_pdf_page_of_rubbish_is_not_kept_as_text():
    got = read("pdf", made.pdf("bcdfg hjklmn pqrst vwxz bcdf ghjkl mnpq rstv wxzb cdfg hjkl mnpqrs tvwxz bcdfghj klmn"))
    assert (got.pages[0].kind, got.pages[0].text) == ("picture", "")


def test_word_keeps_the_order_of_paragraphs_and_tables_and_its_pages():
    got = read("word", made.word("Before the table.", [["Item", "Rate"], ["Cement", "410"]], "After the table.", "---", "On the second page."))
    assert [page.n for page in got.pages] == [1, 2] and got.pages[1].text == "On the second page."
    table = got.tables[0]
    assert (table.page, table.header, table.rows) == (1, ("Item", "Rate"), (("Cement", "410"),))
    assert got.pages[0].text[: table.after].strip() == "Before the table." and got.pages[0].text[table.after:].strip() == "After the table."


def test_word_text_in_the_old_hindi_font_becomes_real_hindi():
    import docx

    file, out = docx.Document(), io.BytesIO()
    paragraph = file.add_paragraph()
    paragraph.add_run("Hkou ").font.name = "Kruti Dev 010"
    paragraph.add_run("fuekZ.k").font.name = "Kruti Dev 010"
    paragraph.add_run(" plan").font.name = "Arial"
    file.save(out)
    assert read("word", out.getvalue()).pages[0].text == "भवन निर्माण plan"


def test_excel_gives_values_under_their_heading_and_no_empty_rows():
    got = read("excel", made.excel(Rates=[["Rates of the year"], [], ["Item", "Unit", "Rate"], ["Cement", "bag", 410.5], [], ["Steel", "kg", 0.1 + 0.2], ["Day", "", datetime(2024, 5, 1)]],
                                   Empty=[], Notes=[["only one cell"]]))
    assert [(page.n, page.sheet, page.kind) for page in got.pages] == [(1, "Rates", "typed"), (2, "Empty", "empty"), (3, "Notes", "typed")]
    table = got.tables[0]
    assert table.title == "Rates - Rates of the year" and table.header == ("Item", "Unit", "Rate")
    assert table.rows == (("Cement", "bag", "410.5"), ("Steel", "kg", "0.3"), ("Day", "", "2024-05-01")) and table.numbers == (4, 6, 7)
    assert got.tables[1].rows == (("only one cell",),)


def test_excel_stops_at_the_limit_of_rows_and_leaves_hidden_sheets():
    import openpyxl

    book, out = openpyxl.Workbook(), io.BytesIO()
    for n in range(50):
        book.active.append([f"row {n}", n])
    hidden = book.create_sheet("Secret")
    hidden.append(["hidden words"])
    hidden.sheet_state = "hidden"
    book.save(out)
    got = read("excel", out.getvalue(), Limits(rows=20, seconds=20))
    assert len(got.pages) == 1 and len(got.tables[0].rows) <= 20 and "hidden words" not in repr(got) and len(got.problems) == 2


def test_slides_are_pages_with_their_notes():
    got = read("slides", made.slides(("Lake villa", "Two floors", "Say the price"), ("Costs", "Forty lakh", "")))
    assert [page.n for page in got.pages] == [1, 2]
    assert "Lake villa" in got.pages[0].text and "Notes: Say the price" in got.pages[0].text and got.pages[1].text == "Costs\nForty lakh"


@pytest.mark.parametrize("data", ["Café भवन".encode(), "Café भवन".encode("utf-16"), b"\xef\xbb\xbf" + "Café भवन".encode(), "Café भवन".encode("utf-16-le")])
def test_text_files_in_different_letters_codes(data):
    if data == "Café भवन".encode("utf-16-le"):
        data = ("Long enough to see the zero bytes. " * 5 + "Café भवन").encode("utf-16-le")
    assert read("text", data).pages[0].text.endswith("Café भवन")
    assert read("text", "Café".encode("cp1252")).pages[0].text == "Café"


@pytest.mark.parametrize(("kind", "data", "state"), [
    ("pdf", b"%PDF-1.4 broken", "damaged"), ("pdf", b"", "damaged"), ("word", b"no zip at all", "damaged"), ("word", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "locked"),
    ("excel", made.word("a word file"), "damaged"), ("slides", b"PK\x03\x04 cut off", "damaged"), ("old", b"anything", "name_only"), ("text", bytes(range(1, 32)) * 50, "damaged")],
    ids=["pdf cut", "pdf empty", "word no zip", "word old", "excel is word", "slides cut", "old", "text is not text"])
def test_bad_files_get_a_reason_and_no_words(kind, data, state):
    got = read(kind, data)
    assert got.state == state and got.problems and not any(page.text for page in got.pages)


def test_a_bomb_is_not_unpacked():
    data = made.bomb()
    start = time.monotonic()
    assert len(data) < 2_000_000 and read("word", data).state == "too_big" and time.monotonic() - start < 2


def _asleep(line, limits):
    line.send_bytes(READY)
    line.recv_bytes(), line.recv_bytes()
    time.sleep(60)


def _greedy(line, limits):
    line.send_bytes(READY)
    line.recv_bytes(), line.recv_bytes()
    kept = [bytearray(os.urandom(1000) * 1000) for _ in range(300)]
    time.sleep(60)
    del kept


def _dying(line, limits):
    line.send_bytes(READY)
    line.recv_bytes(), line.recv_bytes()
    os._exit(3)


@pytest.mark.parametrize(("target", "state"), [(_asleep, "too_slow"), (_greedy, "too_big"), (_dying, "damaged")])
def test_a_file_that_hangs_or_eats_memory_is_ended(target, state):
    reader = Reader(Limits(seconds=2, memory=150_000_000), target=target)
    try:
        assert reader.read("pdf", b"x").state == state and reader._child is None
    finally:
        reader.close()


def test_the_reader_goes_on_after_a_bad_file():
    reader = Reader(SMALL)
    try:
        assert reader.read("pdf", b"broken").state == "damaged"
        assert "slab" in reader.read("pdf", made.pdf("The slab of the terrace is thick enough.")).pages[0].text
        assert memory_of(reader._child.pid) > 1_000_000 and free_memory() > 1_000_000
    finally:
        reader.close()


def test_it_waits_while_memory_or_disk_is_short(tmp_path):
    free, told = [1, 1, 100], []
    pause = Pause(tmp_path, 50, 50, told.append, memory=lambda: free.pop(0) if len(free) > 1 else free[0], disk=lambda _: 100, step=0.01)
    pause.wait(threading.Event())
    assert told == ["waiting: this computer is short of memory", "going on"]


# ---- the whole half, with a made-up drive


@pytest.fixture
def drive(tmp_path):
    one = made.Drive(tmp_path)
    yield one
    one.close()


def run(drive: made.Drive, *more: str, rules: tuple = (), default: object = ("group:staff",)) -> int:
    listed, ruled = drive.write(*rules, default=default)
    return read_there.main(["--list", str(listed), "--rules", str(ruled), "--out", str(drive.folder / "out"), "--connector", drive.address, "--workers", "2",
                            "--free-memory-mb", "1", "--free-disk-mb", "1", *more])


def packets(drive: made.Drive) -> list:
    return [line for file in sorted((drive.folder / "out").glob("batch-*.jsonl.gz")) for line in lines(file)]


def test_only_text_of_open_folders_is_written(drive, capsys):
    drive.put("/Work/Villa/slab.pdf", made.pdf("The terrace slab is 150 mm thick everywhere."))
    drive.put("/Closed/secret.pdf", made.pdf("The hidden price is ninety lakh for the land."))
    drive.put("/Work/PAN card.pdf", made.pdf("Just a file with a telling name on it."))
    drive.put("/Work/scan001.pdf", made.pdf("Income Tax Department\nPermanent Account Number\nABCPK1234L"))
    drive.put("/Work/old.doc", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1 old words")
    drive.put("/Work/broken.docx", b"not a word file")
    assert run(drive, rules=(("/Closed", "nobody"),)) == 0
    got = {line.entry.path: line for line in packets(drive)}
    assert set(got) == {"/Work/Villa/slab.pdf", "/Work/old.doc", "/Work/broken.docx"}
    assert got["/Work/Villa/slab.pdf"].who == ("group:staff",) and "150 mm" in got["/Work/Villa/slab.pdf"].read.pages[0].text
    assert got["/Work/old.doc"].read.state == "name_only" and got["/Work/broken.docx"].read.state == "damaged"
    asked = {path for _, path in drive.asked}
    assert "/Closed/secret.pdf" not in asked and "/Work/PAN card.pdf" not in asked
    out = capsys.readouterr().out
    assert not any(word in out for word in ("secret", "slab", "Villa", "PAN card", "broken.docx", "ninety"))
    everything = b"".join(file.read_bytes() if file.suffix != ".gz" else gzip.decompress(file.read_bytes()) for file in (drive.folder / "out").iterdir())
    assert b"secret" not in everything and b"ninety" not in everything and b"ABCPK" not in everything and b"PAN card" not in everything
    assert sorted(file.suffix for file in (drive.folder / "out").iterdir()) == [".gz", ".jsonl"]


@pytest.mark.skipif(sys.platform == "win32", reason="Windows has no such rights")
def test_packets_are_readable_by_their_owner_only(drive):
    drive.put("/Work/a.txt", b"Words of a small text file.")
    run(drive)
    assert stat.S_IMODE((drive.folder / "out").stat().st_mode) == 0o700
    assert {stat.S_IMODE(file.stat().st_mode) for file in (drive.folder / "out").iterdir()} == {0o600}


def test_a_second_run_fetches_nothing_and_a_changed_file_once(drive):
    drive.put("/Work/a.txt", b"First words of the file.")
    drive.put("/Work/b.txt", b"Words that stay the same.")
    run(drive)
    drive.asked.clear()
    assert run(drive) == 0 and drive.asked == [] and len(packets(drive)) == 2
    drive.put("/Work/a.txt", b"Second words of the same file.", modified=made.DAY + 60)
    run(drive)
    assert drive.asked == [("one", "/Work/a.txt")] and len(packets(drive)) == 3


def test_new_names_are_sent_without_fetching_the_file_again(drive):
    drive.put("/Work/a.txt", b"Words of the file.")
    run(drive)
    drive.asked.clear()
    run(drive, rules=(("/Work", ["user:1"]),))
    last = packets(drive)[-1]
    assert drive.asked == [] and last.read is None and last.who == ("user:1",)


def test_a_file_the_drive_does_not_give_is_tried_again(drive):
    drive.put("/Work/a.txt", b"Words of the file.")
    listed, ruled = drive.write()
    kept = drive.files.pop(("one", "/Work/a.txt"))
    words = ["--list", str(listed), "--rules", str(ruled), "--out", str(drive.folder / "out"), "--connector", drive.address, "--free-memory-mb", "1", "--free-disk-mb", "1"]
    assert read_there.main(words) == 1 and packets(drive) == []
    drive.files["one", "/Work/a.txt"] = kept
    assert read_there.main(words) == 0 and len(packets(drive)) == 1


def test_a_file_over_the_size_limit_is_known_by_name_only(drive):
    drive.put("/Work/a.pdf", made.pdf("Words on the page of a big file.", fill=1_500_000))
    run(drive, "--file-mb", "1")
    assert packets(drive)[0].read.state == "too_big" and packets(drive)[0].read.pages == ()


def test_without_good_rules_nothing_is_read(drive):
    drive.put("/Work/a.txt", b"Words of the file.")
    listed, ruled = drive.write()
    for text in (None, "{"):
        ruled.unlink() if text is None else ruled.write_text(text)
        assert read_there.main(["--list", str(listed), "--rules", str(ruled), "--out", str(drive.folder / "out"), "--connector", drive.address]) == 2
    assert drive.asked == [] and not (drive.folder / "out").exists()


def test_the_connector_must_be_on_this_computer(drive):
    drive.put("/Work/a.txt", b"Words of the file.")
    assert run(drive, "--connector", "http://drive.example:8787") == 2


def test_the_rest_of_a_run_that_was_cut_off_is_removed(drive):
    out = drive.folder / "out"
    out.mkdir()
    (out / "batch-1.part").write_bytes(b"half a packet")
    drive.put("/Work/a.txt", b"Words of the file.")
    run(drive)
    assert not list(out.glob("*.part")) and len(packets(drive)) == 1


def test_packets_that_are_cut_or_changed_are_refused(drive):
    drive.put("/Work/a.txt", b"Words of the file.")
    run(drive)
    file = next((drive.folder / "out").glob("batch-*.gz"))
    text = gzip.decompress(file.read_bytes()).decode().splitlines()
    row = json.loads(text[1])
    for change in ({"hash": "x"}, {"who": ["everybody"]}, {"who": []}, {"entry": ["one", "/a/../b.txt", 5, 5]}, {"at": 5}, {"others": [["one", "b"]]}, {"more": 1},
                   {"read": {**row["read"], "pages": [[2, "typed", "x", None]]}}, {"read": {**row["read"], "state": "fine"}}, {"read": {"state": "ok"}}):
        file.write_bytes(gzip.compress("\n".join([text[0], json.dumps({**row, **change}), text[2], ""]).encode()))
        assert [type(line) for line in lines(file)] == [BadLine]
    for cut in (gzip.compress((text[0] + "\n" + text[1] + "\n").encode()), gzip.compress("\n".join([*text[:2], '{"end": 7}', ""]).encode()), b"nothing", file.read_bytes()[:-20]):
        file.write_bytes(cut)
        with pytest.raises(BadLine):
            list(lines(file))


def test_the_half_runs_from_a_small_folder_without_the_database(tmp_path):
    """Only the files that are named in office/__init__.py are copied; psycopg and qdrant are blocked."""
    here, ingest = Path(read_there.__file__).parent, Path(forge_ingest.__file__).parent
    (tmp_path / "forge_memory" / "office").mkdir(parents=True), (tmp_path / "forge_ingest" / "vendor").mkdir(parents=True)
    shutil.copy(here.parent / "__init__.py", tmp_path / "forge_memory")
    for name in THERE:
        shutil.copy(here / f"{name}.py", tmp_path / "forge_memory" / "office")
    for name in THERE_INGEST:
        shutil.copy(ingest / name, tmp_path / "forge_ingest" / name)
    code = ("import sys\nfor name in ('psycopg', 'qdrant_client', 'docling', 'wordfreq'): sys.modules[name] = None\n"
            "import forge_memory.office.read_there, forge_memory.office.read_pdf, forge_memory.office.read_word, forge_memory.office.read_sheets, forge_memory.office.read_other\n"
            "from forge_memory.office.child import Reader\nprint('works', forge_memory.__file__)")
    done = subprocess.run([sys.executable, "-c", code], cwd=tmp_path, env={**os.environ, "PYTHONPATH": str(tmp_path)}, capture_output=True, text=True, timeout=60)
    assert done.stdout.startswith("works") and str(tmp_path) in done.stdout, done.stderr


def test_zip_parts_with_a_password_are_locked():
    data = bytearray(made.word("words"))
    with zipfile.ZipFile(io.BytesIO(bytes(data))) as box:
        first = box.start_dir
    data[first + 8] |= 1
    assert read("word", bytes(data)).state == "locked"

"""The half beside the database, with packets of the real reading half: rights, copies, moves, changes, and the search over what was loaded."""

from __future__ import annotations

import itertools
import json
from pathlib import Path

import pytest

pytest.importorskip("forge_ingest")
pytest.importorskip("qdrant_client")

import made_drive as made  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.index.worker import Worker  # noqa: E402
from forge_memory.office import load, read_there  # noqa: E402
from forge_memory.office.listing import Entry  # noqa: E402
from forge_memory.office.pieces import pack, pieces_of  # noqa: E402
from forge_memory.office.readers import Page, Read, Table  # noqa: E402
from test_search import WordEmbedder  # noqa: E402

COUNT = itertools.count(1)


class Loader:
    """A made-up drive and one firm's database. Every test has a server name of its own, so tests do not meet each other's files."""

    def __init__(self, folder: Path, firm, monkeypatch) -> None:
        self.drive, self.firm, self.server = made.Drive(folder), firm, f"drive{next(COUNT)}"
        self.rules: list[tuple[str, object]] = []
        self.default: object = ["group:staff"]
        monkeypatch.setattr(load.Settings, "from_env", staticmethod(lambda: firm.settings))
        with admin(firm.settings, firm.database) as con:  # each test starts with an empty drive
            con.execute("DELETE FROM item WHERE type_id = 'office.file'")

    def put(self, path: str, data: bytes | str, **more) -> None:
        self.drive.put(path, data.encode() if isinstance(data, str) else data, server=self.server, **more)

    def files(self) -> tuple[Path, Path]:
        listed, ruled = self.drive.write(default=self.default)
        ruled.write_text(json.dumps({"default": self.default, "rules": [{"server": self.server, "prefix": p, "who": who} for p, who in self.rules]}), encoding="utf8")
        return listed, ruled

    def read(self, *more: str) -> int:
        listed, ruled = self.files()
        return read_there.main(["--list", str(listed), "--rules", str(ruled), "--out", str(self.drive.folder / "out"), "--connector", self.drive.address,
                                "--workers", "1", "--free-memory-mb", "1", "--free-disk-mb", "1", *more])

    def load(self, *more: str, firm=None) -> int:
        listed, ruled = self.files()
        return load.main([(firm or self.firm).database, "--batches", str(self.drive.folder / "out"), "--rules", str(ruled), "--list", str(listed), "--workers", "1", *more])

    def both(self) -> None:
        assert self.read() == 0 and self.load() == 0

    def ask(self, sql: str, *values: object) -> list[tuple]:
        with admin(self.firm.settings, self.firm.database) as con:
            return con.execute(sql, values).fetchall()

    def who(self, title: str) -> list[str]:
        return [row[0] for row in self.ask("SELECT a.who FROM item_access a JOIN item i ON i.id = a.item_id WHERE i.title = %s AND i.type_id = 'office.file' ORDER BY 1", title)]

    def counts(self) -> list[tuple]:
        return self.ask("SELECT (SELECT count(*) FROM item), (SELECT count(*) FROM item_version), (SELECT count(*) FROM reading), (SELECT count(*) FROM piece), "
                        "(SELECT count(*) FROM view), (SELECT count(*) FROM item_access), (SELECT count(*) FROM item_place), (SELECT count(*) FROM index_job), "
                        "(SELECT count(*) FROM custody)")


@pytest.fixture
def one(tmp_path, x, monkeypatch):
    got = Loader(tmp_path, x, monkeypatch)
    yield got
    got.drive.close()
    with admin(x.settings, x.database) as con:  # the project folders of a test are not left for the tests of other files
        con.execute("DELETE FROM item WHERE type_id = 'office.file'")
        con.execute("DELETE FROM thing WHERE app_ref LIKE 'drive:%'")


SLAB = "The terrace slab of the lake house is 150 mm thick."


def test_a_file_gets_its_item_its_pages_and_its_search_entries(one):
    one.put("/Work/Lake house/Slab notes.pdf", made.pdf(SLAB, None, "The staircase of the lake house is 1200 mm wide."))
    one.both()
    title, details, dated = one.ask("SELECT i.title, i.details, v.file_date FROM item i JOIN item_version v ON v.item_id = i.id WHERE i.type_id = 'office.file'")[0]
    assert title == "Slab notes.pdf" and int(dated.timestamp()) == made.DAY
    assert details == {"kind": "pdf", "folder": "Work / Lake house", "dated": "2025-06-15", "pages": 3, "waiting": 1}
    assert one.ask("SELECT g.n, g.how FROM page g JOIN reading r ON r.id = g.reading_id JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id "
                   "WHERE i.type_id = 'office.file' AND r.live ORDER BY 1") == [(1, "text"), (2, "not_read"), (3, "text")]
    rows = one.ask("SELECT p.heading, p.body, l.page, w.body FROM piece p JOIN piece_place l ON l.piece_id = p.id JOIN view w ON w.piece_id = p.id JOIN reading r ON r.id = p.reading_id "
                   "JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id WHERE i.type_id = 'office.file' ORDER BY p.seq")
    assert [(row[1], row[2]) for row in rows] == [(SLAB, 1), ("The staircase of the lake house is 1200 mm wide.", 3)]
    assert rows[0][0] == "Slab notes.pdf | Work / Lake house" and rows[0][3] == f"{rows[0][0]}\n{SLAB}"
    assert one.ask("SELECT o.place, o.state, o.format_id FROM original o JOIN item_version v ON v.hash = o.hash JOIN item i ON i.id = v.item_id WHERE i.type_id = 'office.file'") \
        == [(f"{one.server}/Work/Lake house/Slab notes.pdf", "partial", "pdf")]


def test_all_kinds_are_loaded_and_what_can_not_be_read_is_known_by_name(one, capsys):
    one.put("/W/a.pdf", made.pdf(SLAB))
    one.put("/W/b.docx", made.word("Words of a letter.", [["Item", "Rate"], ["Cement", "410"]]))
    one.put("/W/c.xlsx", made.excel(Rates=[["Item", "Rate"], ["Steel", 72]]))
    one.put("/W/d.pptx", made.slides(("A title", "A line", "A note")))
    one.put("/W/e.txt", "Plain words of a text file.")
    one.put("/W/Old quotation.xls", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1 old")
    one.put("/W/Broken report.docx", b"broken")
    one.both()
    told = capsys.readouterr().out
    assert "7 files, 0 with a problem" in told and not any(word in told for word in ("quotation", "Broken report", "a.pdf", "Cement", one.server))
    names = one.ask("SELECT i.title, p.body FROM piece p JOIN reading r ON r.id = p.reading_id JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id WHERE p.kind = 'name' ORDER BY 1")
    assert [name for name, _ in names] == ["Broken report.docx", "Old quotation.xls"] and "has not been read" in names[0][1]
    assert one.ask("SELECT p.body, l.sheet, l.cell_range FROM piece p JOIN piece_place l ON l.piece_id = p.id WHERE p.kind = 'table' AND l.sheet IS NOT NULL") \
        == [("Rates\n| Item | Rate |\n|---|---|\n| Steel | 72 |", "Rates", "2:2")]


def test_a_second_run_and_the_same_packet_again_change_nothing(one):
    one.put("/W/a.pdf", made.pdf(SLAB))
    one.put("/W/b.txt", "Plain words of a text file.")
    one.both()
    before = one.counts()
    one.both()
    assert one.load("--again") == 0 and one.counts() == before


def test_a_changed_file_gets_a_new_version_and_old_packets_do_not_bring_the_old_one_back(one):
    one.put("/W/a.txt", "The first words of this file.")
    one.both()
    made.later()
    one.put("/W/a.txt", "The second and longer words of this file.", modified=made.DAY + 100)
    one.both()
    assert one.ask("SELECT count(DISTINCT v.item_id), count(*) FROM item_version v JOIN item i ON i.id = v.item_id WHERE i.type_id = 'office.file'") == [(1, 2)]
    before = one.counts()
    one.load("--again")
    assert one.counts() == before


def test_folder_rules_become_rights_and_closed_folders_never_arrive(one):
    one.rules = [("/Closed", "nobody"), ("/Board", ["user:1", "user:2"])]
    one.put("/Work/a.txt", "Words for the staff.")
    one.put("/Board/b.txt", "Words for the board.")
    one.put("/Closed/c.txt", "Words for nobody.")
    one.both()
    assert one.who("a.txt") == ["group:staff"] and one.who("b.txt") == ["user:1", "user:2"]
    assert one.ask("SELECT count(*) FROM item WHERE title = 'c.txt'") == [(0,)]
    assert (one.server, "/Closed/c.txt") not in one.drive.asked


def test_a_folder_that_is_closed_later_is_closed_at_once(one):
    one.put("/Work/Pay/a.txt", "Words about the pay.")
    one.both()
    one.rules = [("/Work/Pay", "nobody")]
    assert one.load() == 0 and one.who("a.txt") == []
    one.rules = []
    assert one.load() == 0 and one.who("a.txt") == ["group:staff"]


def test_the_stricter_of_both_halves_wins_and_stays(one):
    one.rules = [("/Work", ["user:7"])]
    one.put("/Work/a.txt", "Words with two rules.")
    assert one.read() == 0
    one.rules = []
    assert one.load() == 0 and one.who("a.txt") == ["user:7"]
    assert one.load() == 0 and one.who("a.txt") == ["user:7"]


def _two_packets(one: Loader, first: object, second: object) -> tuple[Path, Path]:
    """The same file, sent twice by the reading half with different rules. The older packet comes first in the answer."""
    one.put("/Work/a.txt", "Words with changing rules.")
    out, found = one.drive.folder / "out", []
    for who in (first, second):
        one.rules = [("/Work", who)]
        assert one.read() == 0
        found.append(next(file for file in out.glob("batch-*.jsonl.gz")).rename(out / f"kept{len(found)}"))
        made.later()
    one.rules = []
    return found[0], found[1]


def _load_one(one: Loader, packet: Path) -> None:
    packet.rename(packet.parent / f"batch-{packet.name}.jsonl.gz")
    assert one.load() == 0


def test_an_older_packet_never_lifts_a_newer_limit(one):
    older, newer = _two_packets(one, ["group:staff"], ["user:7"])
    with_words = older.read_bytes()
    _load_one(one, older)
    _load_one(one, newer)
    assert one.who("a.txt") == ["user:7"]
    older.write_bytes(with_words)
    _load_one(one, older)
    assert one.who("a.txt") == ["user:7"]


def test_a_limit_that_is_lifted_by_a_newer_packet_is_gone(one):
    older, newer = _two_packets(one, ["user:7"], ["group:staff"])
    again = older.read_bytes()
    _load_one(one, older)
    assert one.who("a.txt") == ["user:7"]
    _load_one(one, newer)
    assert one.who("a.txt") == ["group:staff"]
    older.write_bytes(again)
    _load_one(one, older)
    assert one.who("a.txt") == ["group:staff"]


def test_when_the_two_halves_name_different_people_nobody_reads_it(one):
    older, newer = _two_packets(one, ["group:staff"], ["user:7"])
    one.rules = [("/Work", ["user:8"])]
    _load_one(one, older)
    assert one.who("a.txt") == ["user:8"]
    _load_one(one, newer)
    assert one.who("a.txt") == []
    one.rules = []
    assert one.load() == 0 and one.who("a.txt") == ["user:7"]


def test_a_closed_folder_in_our_own_rules_stops_a_packet_that_says_open(one):
    one.put("/Work/a.txt", "Words that were open there.")
    assert one.read() == 0
    one.rules = [("/Work", "nobody")]
    assert one.load() == 0 and one.ask("SELECT count(*) FROM item WHERE title = 'a.txt'") == [(0,)]


def test_a_file_that_moves_into_a_closed_folder_loses_its_readers(one):
    one.rules = [("/Closed", "nobody")]
    one.put("/Work/a.txt", "Words that move away.")
    one.both()
    one.drive.move("/Work/a.txt", "/Closed/a.txt", server=one.server)
    one.both()
    assert one.who("a.txt") == []


def test_a_file_that_moves_to_another_open_folder_stays_the_same_file(one):
    one.rules = [("/Board", ["user:1"])]
    one.put("/Work/a.txt", "Words that move to the board.")
    one.both()
    one.drive.move("/Work/a.txt", "/Board/a.txt", server=one.server)
    one.both()
    assert one.who("a.txt") == ["user:1"]
    assert one.ask("SELECT count(*), max(details ->> 'folder') FROM item WHERE type_id = 'office.file'") == [(1, "Board")]


def test_a_copy_that_appears_in_a_closed_folder_closes_the_open_file(one):
    one.rules = [("/Closed", "nobody")]
    one.put("/Work/a.txt", "Words that get a copy.")
    one.both()
    one.put("/Closed/a.txt", "Words that get a copy.")
    one.both()
    assert one.who("a.txt") == []


def test_the_same_words_under_another_name_have_the_stricter_rights(one):
    one.rules = [("/Board", ["user:1"])]
    one.put("/Work/a.txt", "The very same words in two files.")
    one.both()
    one.put("/Board/b.txt", "The very same words in two files.")
    one.both()
    assert one.who("a.txt") == ["user:1"] and one.who("b.txt") == ["user:1"]


def test_when_one_of_two_copies_changes_it_becomes_a_file_of_its_own(one):
    one.put("/Work/One/a.txt", "Words of both copies.")
    one.put("/Work/Two/more/a.txt", "Words of both copies.")
    one.both()
    assert one.ask("SELECT count(*) FROM item WHERE type_id = 'office.file'") == [(1,)]
    made.later()
    one.put("/Work/Two/more/a.txt", "Words of the second copy only, and longer.", modified=made.DAY + 5)
    one.both()
    rows = one.ask("SELECT i.id, count(DISTINCT v.hash), count(DISTINCT p.source_key) FROM item i JOIN item_version v ON v.item_id = i.id JOIN item_place p ON p.item_id = i.id "
                   "WHERE i.type_id = 'office.file' GROUP BY 1")
    assert [row[1:] for row in rows] == [(1, 1), (1, 1)]


def test_what_a_person_decided_by_hand_stays(one):
    one.put("/Work/a.txt", "Words with a rule by hand.")
    one.both()
    item = one.ask("SELECT id FROM item WHERE title = 'a.txt' AND type_id = 'office.file'")[0][0]
    with admin(one.firm.settings, one.firm.database) as con:
        con.execute("INSERT INTO item_access (item_id, who, allow, given_by) VALUES (%s, 'user:3', FALSE, 'user:1')", (item,))
    one.both()
    assert one.ask("SELECT who, allow FROM item_access WHERE item_id = %s ORDER BY 1", item) == [("group:staff", True), ("user:3", False)]


def test_a_list_that_misses_many_files_changes_nothing_but_still_closes(one, capsys):
    one.rules = []
    for n in range(30):
        one.put(f"/Work/{'Pay' if n < 3 else 'Plans'}/file {n}.txt", f"Words of file number {n}.")
    one.both()
    kept = dict(one.drive.files)
    one.drive.files = {place: data for place, data in kept.items() if place[1].endswith(("file 1.txt", "file 9.txt"))}
    one.rules = [("/Work/Pay", "nobody")]
    assert one.load() == 2 and "NOTHING LOADED" in capsys.readouterr().out
    assert one.who("file 1.txt") == [] and one.who("file 2.txt") == [] and one.who("file 20.txt") == ["group:staff"]
    assert one.load("--many-gone-is-right") == 0 and one.who("file 20.txt") == [] and one.who("file 9.txt") == ["group:staff"]


def test_identity_papers_in_a_packet_are_refused_here_too(one, monkeypatch):
    one.put("/Work/scan 7.txt", "INCOME TAX DEPARTMENT\nPermanent Account Number\nABCPK1234L")
    monkeypatch.setattr(read_there, "without_identity", lambda read: read)
    one.both()
    assert one.ask("SELECT count(*) FROM item WHERE title = 'scan 7.txt'") == [(0,)]


def test_a_page_with_an_identity_paper_is_left_out_of_a_long_file(one):
    pages = [f"Page {n} of the tender speaks about the work to be done." for n in range(1, 9)]
    one.put("/Work/tender.pdf", made.pdf(*pages[:4], "Income Tax Department\nPermanent Account Number\nABCPK1234L", *pages[5:]))
    one.both()
    body = " ".join(row[0] for row in one.ask("SELECT p.body FROM piece p JOIN reading r ON r.id = p.reading_id JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id "
                                              "WHERE i.title = 'tender.pdf' AND i.type_id = 'office.file'"))
    assert "ABCPK1234L" not in body and "Page 4 of" in body and "Page 8 of" in body


def test_without_good_rules_or_list_nothing_is_loaded(one):
    one.put("/Work/a.txt", "Words that must wait.")
    assert one.read() == 0
    listed, ruled = one.files()
    words = [one.firm.database, "--batches", str(one.drive.folder / "out"), "--rules", str(ruled), "--list", str(listed)]
    ruled.write_text("{")
    assert load.main(words) == 2
    ruled.unlink()
    assert load.main(words) == 2
    one.files()
    listed.write_text("")
    assert load.main(words) == 2
    assert one.ask("SELECT count(*) FROM item WHERE type_id = 'office.file'") == [(0,)]


def test_a_library_never_takes_office_files(one):
    one.put("/Work/a.txt", "Words that stay in the firm.")
    listed, ruled = one.files()
    assert load.main(["forge_law", "--batches", str(one.drive.folder), "--rules", str(ruled), "--list", str(listed)]) == 2


def test_a_folder_that_is_named_as_a_project_becomes_one(one):
    one.rules = [("/Work/Secret tower", ["user:1"])]
    one.put("/Work/Lake house/a.txt", "Words of the lake house.")
    one.put("/Work/Secret tower/b.txt", "Words of the tower.")
    one.put("/Work/Other/c.txt", "Words of no project.")
    plan = one.drive.folder / "projects.json"
    plan.write_text(json.dumps([{"server": one.server, "prefix": "/Work/Lake house", "name": "Lake house"}, {"server": one.server, "prefix": "/Work/Secret tower", "name": "Tower"},
                                {"server": one.server, "prefix": "/Work/Other", "name": "Unknown", "project": "app-nowhere"}]))
    assert one.read() == 0 and one.load("--projects", str(plan)) == 0
    assert one.ask("SELECT i.title, t.name FROM item i LEFT JOIN item_scope s ON s.item_id = i.id LEFT JOIN thing t ON t.id = s.thing_id WHERE i.type_id = 'office.file' ORDER BY 1") \
        == [("a.txt", "Lake house"), ("b.txt", "Tower"), ("c.txt", None)]
    with one.firm.login("chat") as con:
        assert "Tower" not in [row[0] for row in con.execute("SELECT name FROM my_projects(%s)", (one.firm.make_pass("group:staff"),)).fetchall()]


def test_two_firms_never_mix(one, y):
    one.put("/Work/a.txt", "Words of the first firm only.")
    one.both()
    with admin(y.settings, y.database) as con:
        assert con.execute("SELECT count(*) FROM item WHERE type_id = 'office.file'").fetchone() == (0,)
        assert con.execute("SELECT count(*) FROM piece WHERE body LIKE '%%first firm only%%'").fetchone() == (0,)


def test_staff_find_a_loaded_sentence_and_an_outsider_does_not(one, office):
    one.rules = [("/Board", ["user:11"])]
    one.put("/Work/Lake house/heights.pdf", made.pdf("First page about nothing much at all.", "The parapet wall of the boat shed is 1100 mm high."))
    one.put("/Board/price.txt", "The parapet wall of the boat shed costs nine lakh.")
    one.both()
    Worker(office.con, office.store, WordEmbedder(), office.build).run_until_quiet()
    question = "parapet wall boat shed"

    def found(*names: str) -> list[tuple[str, int]]:
        return [(hit.paper, hit.page) for hit in office.ask(office.person(*names), question=question) if "parapet" in hit.body]

    assert found("user:10", "group:staff") == [("heights.pdf", 2)]
    assert sorted(found("user:11", "group:staff")) == [("heights.pdf", 2), ("price.txt", 1)]
    assert found("user:99") == []
    one.rules = [("/Board", ["user:11"]), ("/Work/Lake house", "nobody")]
    assert one.load() == 0 and found("user:10", "group:staff") == []  # closed at the door, before the search copy knows


# ---- cutting

ENTRY = Entry("one", "/Work/Lake house/a.pdf", 5, made.DAY)


def test_pieces_have_a_good_size_and_lose_no_word():
    text = "\n\n".join(" ".join(f"word{p}x{n}" for n in range(60)) + "." for p in range(40))
    parts = pack(text)
    assert all(800 <= len(part) <= 1700 for part in parts[:-1]) and " ".join(" ".join(parts).split()) == " ".join(text.split())
    assert all(len(part) <= 1700 for part in pack("x" * 9000)) and "".join(pack("x" * 9000)) == "x" * 9000


def test_a_piece_never_runs_over_a_page_and_a_table_keeps_its_place():
    read = Read("ok", (Page(1, "typed", "Before.After."), Page(2, "typed", "Second page.")), (Table(1, 7, "", ("A", "B"), (("1", "2"),)),))
    assert [(piece.kind, piece.page, piece.body) for piece in pieces_of(ENTRY, read)] == [
        ("clause", 1, "Before."), ("table", 1, "\n| A | B |\n|---|---|\n| 1 | 2 |"), ("clause", 1, "After."), ("clause", 2, "Second page.")]


def test_a_long_table_repeats_its_heading_and_a_wide_one_says_it_in_words():
    rows = tuple((f"item {n}", str(n)) for n in range(300))
    parts = pieces_of(ENTRY, Read("ok", (Page(1, "typed", "", "S"),), (Table(1, 0, "Rates", ("Item", "Rate"), rows, tuple(range(2, 302))),)))
    assert len(parts) > 3 and all(part.body.startswith("Rates\n| Item | Rate |") and len(part.body) <= 1600 for part in parts)
    assert parts[0].cells.startswith("2:") and parts[-1].cells.endswith(":301") and sum(part.body.count("| item ") for part in parts) == 300
    wide = tuple(f"A long name of column {n}" for n in range(40))
    parts = pieces_of(ENTRY, Read("ok", (Page(1, "typed", "", "S"),), (Table(1, 0, "Wide", wide, (tuple(str(n) for n in range(40)),) * 5),)))
    assert all(part.kind == "clause" and len(part.body) <= 1700 for part in parts) and "A long name of column 39 = 39" in parts[0].body + parts[1].body

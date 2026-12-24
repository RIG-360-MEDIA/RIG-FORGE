"""Files that are not opened yet: known by name, folder and day; pictures by their folder; the same rules as for documents."""

from __future__ import annotations

from datetime import date

import pytest

pytest.importorskip("forge_ingest")
pytest.importorskip("qdrant_client")

import made_drive as made  # noqa: E402

from forge_memory.index.worker import Worker  # noqa: E402
from forge_memory.office import load, names  # noqa: E402
from forge_memory.office.listing import PICTURES, Entry  # noqa: E402
from forge_memory.office.names import CAMERA, told, told_of_pictures  # noqa: E402
from forge_memory.search.found import Hit  # noqa: E402
from forge_memory.search.office import FILE_WANTED, OfficeFinder, _one_of_each, own_work_first  # noqa: E402
from test_office_load import Loader, one  # noqa: E402, F401
from test_search import WordEmbedder  # noqa: E402


def _names(one: Loader, monkeypatch) -> int:
    monkeypatch.setattr(names.Settings, "from_env", staticmethod(lambda: one.firm.settings))
    listed, ruled = one.files()
    return names.main([one.firm.database, "--rules", str(ruled), "--list", str(listed)])


def _drive(one: Loader) -> None:
    one.rules = [("/Board", "nobody"), ("/Accounts", ["user:11"])]
    one.put("/Work/Lake house/plans/ground floor.dwg", "x" * 200_000)
    one.put("/Backup/ground floor.dwg", "x" * 200_000)
    one.put("/Work/Lake house/Lake house central.rvt", "y" * 10)
    one.put("/Work/Lake house/site/IMG_2001.jpg", "a")
    one.put("/Work/Lake house/site/north wall crack.jpg", "bb")
    one.put("/Work/Lake house/site/aadhaar card.jpg", "ccc")
    one.put("/Work/Lake house/site/board member.jpg", "dddd")
    one.put("/Board/board member.jpg", "dddd")
    one.put("/Board/secret tower.dwg", "z")
    one.put("/Accounts/garage.dwg", "zz")
    one.put("/Software/setup/sample.dwg", "zzz")
    one.put("/Work/empty.dwg", "")


def test_every_file_has_an_entry_and_closed_ones_have_none(one, monkeypatch, capsys):
    _drive(one)
    assert _names(one, monkeypatch) == 0
    said = capsys.readouterr().out
    assert "ground floor" not in said and "Lake house" not in said, "it prints counts, never names"
    assert sorted(row[0] for row in one.ask("SELECT title FROM item WHERE type_id = 'office.file'")) == ["Lake house central.rvt", "Pictures in site", "garage.dwg", "ground floor.dwg"]
    assert one.who("ground floor.dwg") == ["group:staff"] and one.who("garage.dwg") == ["user:11"] and one.who("Pictures in site") == ["group:staff"]
    words = one.ask("SELECT p.body FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id WHERE i.title = 'Pictures in site'")[0][0]
    assert "2 in this folder (jpg 2)" in words and "north wall crack" in words
    assert "IMG_2001" not in words and "aadhaar" not in words and "board member" not in words, "camera names say nothing; the others are not for everybody"
    assert {row[0] for row in one.ask("SELECT DISTINCT w.kind FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id JOIN item_version v ON v.hash = r.hash "
                                      "JOIN item i ON i.id = v.item_id AND i.type_id = 'office.file' JOIN item_place l ON l.item_id = i.id AND l.gone_at IS NULL")} == {"card"}
    assert one.ask("SELECT count(*) FROM item_place WHERE source_key LIKE '%%ground floor.dwg'")[0][0] == 2


def test_a_second_run_changes_nothing_and_the_document_loader_leaves_them_alone(one, monkeypatch):
    _drive(one)
    _names(one, monkeypatch)
    before = one.counts()
    assert _names(one, monkeypatch) == 0 and one.counts() == before
    one.both()
    one.load()
    assert one.ask("SELECT count(*) FROM item_place WHERE gone_at IS NOT NULL OR missed > 0")[0][0] == 0, "also the entry of a folder is not taken for gone"


def test_new_pictures_make_a_new_version_of_the_entry(one, monkeypatch):
    _drive(one)
    _names(one, monkeypatch)
    made.later()
    one.put("/Work/Lake house/site/roof tiles.jpg", "eeeee", modified=made.DAY + 86_400)
    assert _names(one, monkeypatch) == 0
    bodies = one.ask("SELECT p.body FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id "
                     "WHERE i.title = 'Pictures in site' ORDER BY v.id DESC LIMIT 1")
    assert "3 in this folder" in bodies[0][0] and "roof tiles" in bodies[0][0]
    assert one.ask("SELECT count(*) FROM item WHERE title = 'Pictures in site'")[0][0] == 1


def test_a_wanted_file_is_found_and_names_do_not_push_out_what_was_read(one, office, monkeypatch):
    _drive(one)
    for n in range(9):
        one.put(f"/Work/Lake house/note {n}.txt", f"The ground floor of the lake house has {n + 3} rooms and a wide door.")
    one.both()
    _names(one, monkeypatch)
    Worker(office.con, office.store, WordEmbedder(), office.build).run_until_quiet()

    def kinds(question: str, *who: str) -> list[str]:
        return [hit.kind for hit in office.ask(office.person(*who), question=question)]

    wanted = office.ask(office.person("user:10", "group:staff"), question="where is the drawing of the ground floor")
    assert any(hit.paper == "ground floor.dwg" and "AutoCAD" in hit.body and hit.kind == "name" for hit in wanted)
    assert not any("secret" in hit.body or "garage" in hit.body for hit in office.ask(office.person("user:10", "group:staff"), question="drawing garage secret tower"))
    assert kinds("how many rooms has the ground floor of the lake house", "user:10", "group:staff").count("name") <= 1


def test_what_is_said_about_a_file():
    words = told(Entry("one", "/Work/Lake house/section A.dwg", 2_400_000, made.DAY))
    assert words.startswith("Drawing (AutoCAD): section A.dwg\nFolder: Work / Lake house\nLast changed: 15 June 2025. Size: 2.4 MB.") and "has not been read" in words
    many = told_of_pictures(["Work", "site"], [Entry("one", f"/Work/site/view {'x' * (n % 7)}{chr(97 + n % 26)} {n}.png", 5, made.DAY + n * 86_400) for n in range(300)])
    assert "300 in this folder (png 300)" in many and len(many) < 1500


@pytest.mark.parametrize("name, empty", [("IMG_2001", True), ("DSC-0044", True), ("WhatsApp Image 2025-05-03 at 10.22.33 AM", True), ("20250503_102233", True), ("DJI_0001", True),
                                         ("north wall crack", False), ("Plan 3", False), ("Photo of the gate", False), ("5", True)])
def test_names_a_camera_gives_say_nothing(name, empty):
    assert bool(CAMERA.match(name)) is empty


@pytest.mark.parametrize("question, wanted", [("where is the revit file of the lake house?", True), ("site photos", True), ("lake house ka naksha kahan hai", True), ("क्या लेक हाउस का नक्शा है?", True),
                                              ("how thick is the slab?", False), ("what did we agree on the fee?", False)])
def test_when_a_file_itself_is_wanted(question, wanted):
    assert bool(FILE_WANTED.search(question)) is wanted


def test_the_order_of_passages_and_names():
    mix = OfficeFinder._with_names
    assert mix([1, 2, 3, 4], [9, 8], "where is the drawing", 4)[:3] == [1, 9, 8]
    assert mix(list(range(8)), [90, 80], "how thick", 8)[:8] == [0, 1, 2, 3, 4, 5, 6, 90]
    assert mix([1], [9, 8], "how thick", 8) == [1, 9, 8] and mix([], [9], "how thick", 8) == [9]


def _file(piece: int, paper: str, folder: str = "Work", file: str = "", dated: str = "2025-01-01") -> Hit:
    return Hit(piece, file or paper, 1, [], paper, date.fromisoformat(dated), "", None, "name", f"Model: {paper}\nFolder: {folder}", None, "office", "", None, False)


def test_older_savings_of_one_model_are_told_once():
    saved = [_file(1, "Tower.0031.rvt"), _file(2, "Tower.0030.rvt"), _file(3, "Tower.rvt"), _file(4, "Tower.0031.rvt", "Archive"), _file(5, "Tower 2.rvt"), _file(6, "Plan (2).dwg"), _file(7, "AutoSave_Tower.rvt")]
    assert _one_of_each(saved) == [3, 4, 5, 6]
    assert _one_of_each([_file(1, "A.0001.rvt", dated="2024-01-01"), _file(2, "A.0002.rvt", dated="2025-01-01")]) == [2]


def test_general_books_come_behind_the_own_work_unless_they_are_asked_for():
    found = [_file(1, "NBC_2016 volume 1.pdf"), _file(2, "fee offer.docx"), _file(3, "DSR 2023.pdf"), _file(4, "minutes.pdf")]
    assert [hit.piece for hit in own_work_first(found, "what did we offer the client?")] == [2, 4, 1, 3]
    assert [hit.piece for hit in own_work_first(found, "what does the NBC say on lifts?")] == [1, 2, 3, 4]


def test_one_thick_file_does_not_fill_the_list():
    found = [*(_file(n, "report.pdf", file="r") for n in range(6)), _file(9, "minutes.pdf")]
    assert [hit.piece for hit in own_work_first(found, "how thick is the slab?")] == [0, 1, 2, 9, 3, 4, 5]


def test_the_entry_of_a_folder_is_a_picture_entry():
    assert Entry("one", f"/Work/v1.2/{PICTURES}", 1, made.DAY).kind == "picture" and load.places_of_folders

"""Photos: small copies made beside the drive, with the same closed doors as documents."""

from __future__ import annotations

import base64
import gzip
import io
import json
import re

import pytest

pytest.importorskip("PIL")
for name in ("docx", "openpyxl", "pptx", "forge_ingest"):  # the made-up drive needs them
    pytest.importorskip(name)

import made_drive as made  # noqa: E402
from PIL import Image  # noqa: E402

from forge_memory.office import pictures_there  # noqa: E402


def photo(wide: int = 1600, high: int = 1200, kind: str = "JPEG", colour: object = (200, 40, 40), turned: int = 0, taken: str = "", mode: str = "RGB") -> bytes:
    out, picture = io.BytesIO(), Image.new(mode, (wide, high), colour)
    exif = Image.Exif()
    if turned:
        exif[274] = turned
    if taken:
        exif[306] = taken
        exif[34853] = {2: (17.0, 24.0, 0.0)}  # the place where it was taken
    picture.save(out, kind, **({"exif": exif} if kind == "JPEG" else {}))
    return out.getvalue()


def opened(got: dict) -> Image.Image:
    return Image.open(io.BytesIO(base64.b64decode(got["small"])))


def test_a_photo_becomes_small_upright_and_loses_the_place_where_it_was_taken():
    got = pictures_there.shrink(photo(turned=6, taken="2024:03:09 10:11:12"))
    small = opened(got)
    assert small.size == (600, 800) and got["taken"] == "2024-03-09" and (got["wide"], got["high"]) == (1600, 1200)
    assert not dict(small.getexif()) and len(base64.b64decode(got["small"])) < 100_000


def test_icons_broken_files_and_days_that_can_not_be():
    assert pictures_there.shrink(photo(64, 64, "PNG")) == {"problem": "an icon"}
    assert pictures_there.shrink(b"no picture at all")["problem"].startswith("not opened")
    assert pictures_there.shrink(photo()[:900])["problem"].startswith("not opened")
    assert pictures_there.shrink(photo(taken="0000:00:00 00:00:00"))["taken"] is None


def test_what_is_see_through_becomes_white():
    small = opened(pictures_there.shrink(photo(400, 300, "PNG", (0, 0, 0, 0), mode="RGBA")))
    assert min(small.getpixel((10, 10))) > 250


@pytest.fixture
def drive(tmp_path):
    one = made.Drive(tmp_path)
    yield one
    one.close()


def run(drive: made.Drive, *more: str, rules: tuple = ()) -> int:
    listed, ruled = drive.write(*rules)
    return pictures_there.main(["--list", str(listed), "--rules", str(ruled), "--out", str(drive.folder / "out"), "--connector", drive.address, "--free-memory-mb", "1",
                                "--free-disk-mb", "1", *more])


def sent(drive: made.Drive) -> dict[str, dict]:
    found = {}
    for file in sorted((drive.folder / "out").glob("batch-*.jsonl.gz")):
        head, *rows, end = [json.loads(line) for line in gzip.decompress(file.read_bytes()).splitlines()]
        assert head["reader"] == ["office-pictures", "1"] and end == {"end": len(rows)}
        found.update({row["entry"][1]: row for row in rows})
    return found


def test_only_pictures_of_open_folders_are_fetched_and_no_name_is_printed(drive, capsys):
    drive.put("/Work/Villa/front.jpg", photo())
    drive.put("/Work/Villa/plan.pdf", b"%PDF")
    drive.put("/Closed/party.jpg", photo(colour=(1, 2, 3)))
    drive.put("/Work/aadhar card.jpg", photo(colour=(4, 5, 6)))
    drive.put("/Work/broken.png", b"no picture at all, only words")
    assert run(drive, rules=(("/Closed", "nobody"),)) == 0
    got = sent(drive)
    assert set(got) == {"/Work/Villa/front.jpg", "/Work/broken.png"} == {path for _, path in drive.asked}
    assert "small" in got["/Work/Villa/front.jpg"]["picture"] and got["/Work/Villa/front.jpg"]["who"] == ["group:staff"] and "problem" in got["/Work/broken.png"]["picture"]
    out = capsys.readouterr().out
    assert not any(word in out for word in ("front", "Villa", "party", "aadhar", "broken.png"))


def test_a_second_run_fetches_only_what_is_new_and_what_failed(drive):
    drive.put("/Work/a.jpg", photo())
    listed, ruled = drive.write()
    assert run(drive) == 0
    drive.asked.clear()
    drive.put("/Work/b.jpg", photo(colour=(9, 9, 9)))
    assert run(drive) == 0 and drive.asked == [("one", "/Work/b.jpg")]


def test_a_picture_over_the_limit_is_not_fetched(drive):
    drive.put("/Work/a.jpg", photo() + b"\0" * 1_100_000)
    assert run(drive, "--file-mb", "1") == 0 and drive.asked == []


# ---- the half beside the database


pytest.importorskip("qdrant_client")
pytest.importorskip("fastapi")

import numpy as np  # noqa: E402
import psycopg  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.index.run import open_store  # noqa: E402
from forge_memory.office import names, pictures, see  # noqa: E402
from forge_memory.search.office import Person  # noqa: E402
from forge_memory.search.pictures import BUILD, PictureFinder, only_pictures, telling, what_to_see  # noqa: E402
from test_office_load import Loader, one  # noqa: E402, F401

COLOURS = {"red": (200, 30, 30), "green": (30, 200, 30), "blue": (30, 30, 200)}


class ColourEyes:
    """Knows three colours. A blue picture looks like an identity card."""

    name, dims = "colours", 3

    def words(self, texts):
        return np.array([self._one(text.lower()) for text in texts], dtype=np.float32)

    @staticmethod
    def _one(text: str) -> list[float]:
        if text in {paper.lower() for paper in see.PRIVATE}:
            return [0, 0, 1]
        held = [float(re.search(rf"\b{colour}\b", text) is not None) for colour in COLOURS]
        return held if any(held) else [0.6, 0.6, 0]

    def pictures(self, small):
        rows = []
        for data in small:
            rows.append(np.asarray(Image.open(io.BytesIO(data)).convert("RGB").resize((1, 1)), dtype=np.float32)[0, 0])
        return np.stack([row / np.linalg.norm(row) for row in rows])


def shot(colour: str, extra: int = 0) -> bytes:
    r, g, b = COLOURS[colour]
    return photo(400 + extra, 300, colour=(r, g, b))


@pytest.fixture
def house(one, monkeypatch):  # noqa: F811
    """Pictures of a made-up drive, fetched, loaded, looked at, and in the search copy."""
    with admin(one.firm.settings, one.firm.database) as con:
        con.execute("DELETE FROM picture")
    one.rules = [("/Board", "nobody"), ("/Accounts", ["user:11"])]
    one.put("/Work/Lake villa/site/IMG_1.jpg", shot("red"))
    one.put("/Work/Tower/IMG_2.jpg", shot("red", 8))
    one.put("/Work/Tower/IMG_3.jpg", shot("green"))
    one.put("/Work/Tower/IMG_4.jpg", shot("blue"))
    one.put("/Board/IMG_5.jpg", shot("red", 16))
    one.put("/Accounts/IMG_6.jpg", shot("red", 24))
    one.put("/Accounts/IMG_7.jpg", shot("green", 24))
    one.put("/Work/Tower/IMG_7.jpg", shot("green", 24))
    monkeypatch.setattr(pictures.Settings, "from_env", staticmethod(lambda: one.firm.settings))
    worker, chat = one.firm.login("worker"), one.firm.login("chat")
    store = open_store(worker, one.firm.database, BUILD)

    def bring(*more: str) -> int:
        listed, ruled = one.files()
        words = ["--rules", str(ruled), "--list", str(listed)]
        assert names.main([one.firm.database, *words]) == 0
        assert pictures_there.main([*words, "--out", str(one.drive.folder / "pics"), "--connector", one.drive.address, "--free-memory-mb", "1", "--free-disk-mb", "1"]) == 0
        return pictures.main([one.firm.database, *words, "--packets", str(one.drive.folder / "pics"), *more])

    def look() -> tuple:
        see.make(store, 3)
        return see.look_at_new(worker, ColourEyes(), lambda _: None), see.bring_up(worker, store, "colours")

    def person(*who: str) -> Person:
        return Person(one.firm.make_pass(*who), who)

    got = type("House", (), {"one": one, "bring": staticmethod(bring), "look": staticmethod(look), "person": staticmethod(person), "chat": chat,
                             "store": store, "finder": PictureFinder(chat, store, ColourEyes())})
    yield got
    if store.client.collection_exists(store.collection):
        store.drop()
    worker.close()
    chat.close()


def _names(found) -> set[str]:
    return {picture.name for picture in found}


def test_a_picture_is_found_by_its_look_and_only_by_those_who_may_open_its_folder(house, capsys):
    assert house.bring() == 0
    out = capsys.readouterr().out
    assert "IMG_" not in out and "Tower" not in out, "it prints counts, never names"
    staff, eleven = house.person("user:1", "group:staff"), house.person("user:11", "group:staff")
    assert house.one.ask("SELECT count(*) FROM picture WHERE state = 'seen'")[0][0] == 0, "nobody has looked yet"
    (seen, thrown), (there, written, gone) = house.look()
    assert (seen, thrown, there, written, gone) == (6, 1, 5, 5, 0), "the closed one never came, the copy of a stricter folder keeps its rights"
    assert _names(house.finder.find([staff], "show me red photos")) == {"IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"}
    assert house.finder.find([staff], "show me green photos")[0].name == "IMG_3.jpg"
    assert "IMG_6.jpg" in _names(house.finder.find([eleven], "red photos")) and "IMG_6.jpg" not in _names(house.finder.find([eleven, staff], "red photos"))
    assert house.finder.find([house.person("user:9")], "red photos") == []


def test_wrong_names_beside_a_pass_show_nothing_more(house):
    house.bring()
    house.look()
    honest = house.person("user:1", "group:staff")
    assert "IMG_6.jpg" not in _names(house.finder.find([Person(honest.seal, ("user:11", "group:staff"))], "red photos"))
    hidden = house.one.ask("SELECT id FROM picture WHERE name = 'IMG_6.jpg'")[0][0]
    assert house.finder.small([honest], hidden) is None and house.finder.small([house.person("user:11")], hidden)[:2] == b"\xff\xd8"
    assert house.finder.small([house.person("user:11"), honest], hidden) is None


def test_a_private_paper_is_deleted_and_never_shown(house):
    house.bring()
    house.look()
    assert house.one.ask("SELECT state, small, meaning FROM picture WHERE name = 'IMG_4.jpg'") == [("private", None, None)]
    assert "IMG_4.jpg" not in _names(house.finder.find([house.person("user:1", "group:staff")], "blue photos"))
    assert house.bring() == 0 and house.look()[0] == (0, 0), "it does not come back by itself"


def test_a_folder_that_the_question_names_comes_first(house):
    house.bring()
    house.look()
    staff = house.person("user:1", "group:staff")
    assert house.finder.find([staff], "photos of the lake villa")[0].name == "IMG_1.jpg"
    assert house.finder.find([staff], "red photos of the tower")[0].name == "IMG_2.jpg"


def test_a_folder_that_is_closed_later_takes_its_pictures_along(house):
    house.bring()
    house.look()
    house.one.rules.append(("/Work/Tower", "nobody"))
    staff = house.person("user:1", "group:staff")
    listed, ruled = house.one.files()
    assert house.one.load() == 0, "the entry of the folder is closed at once"
    assert _names(house.finder.find([staff], "red photos")) == {"IMG_1.jpg"}
    house.bring()
    assert house.look()[1][2] == 3 and house.one.ask("SELECT count(*) FROM picture WHERE place LIKE '%%Tower%%'")[0][0] == 0


def test_a_picture_that_looks_different_now_is_written_again(house):
    house.bring()
    house.look()
    assert house.look()[1][1] == 0
    with admin(house.one.firm.settings, house.one.firm.database) as con:
        con.execute("UPDATE picture SET meaning = %s WHERE id = (SELECT min(id) FROM picture WHERE state = 'seen')", (see.pack([0.0, 0.6, 0.8]),))
    assert house.look()[1][1] == 1


def test_a_broken_list_does_not_empty_the_pictures(house, monkeypatch):
    house.bring()
    with admin(house.one.firm.settings, house.one.firm.database) as con:
        con.execute("INSERT INTO picture (place, folder, hash, name, changed, wide, high, small) SELECT 'gone/x/' || n, 'gone/x', repeat('a', 64), 'x', now(), 1, 1, 'x' FROM generate_series(1, 300) n")
    listed, ruled = house.one.files()
    words = [house.one.firm.database, "--rules", str(ruled), "--list", str(listed), "--packets", str(house.one.drive.folder / "pics")]
    assert pictures.main(words) == 2 and house.one.ask("SELECT count(*) FROM picture")[0][0] > 300
    assert pictures.main([*words, "--many-gone-is-right"]) == 0 and house.one.ask("SELECT count(*) FROM picture")[0][0] == 6


@pytest.mark.parametrize("change", [{"picture": {"small": base64.b64encode(b"<script>").decode(), "wide": 5, "high": 5, "taken": None}}, {"hash": "x"}, {"entry": ["one", "/a/../b.jpg", 1, 1]},
                                    {"entry": ["one", "/a/b.pdf", 1, 1]}, {"more": 1}, {"picture": {"small": 7}}, {"who": 5}])
def test_a_line_that_is_not_ours_is_refused(change):
    good = {"entry": ["one", "/a/b.jpg", 1, 1], "others": [], "who": ["group:staff"], "hash": "a" * 64, "at": 1,
            "picture": {key: value for key, value in pictures_there.shrink(photo()).items()}}
    assert pictures.check(good).wide == 1600
    with pytest.raises(pictures.BadLine):
        pictures.check({**good, **change})


def test_other_programs_can_not_read_the_pictures(house):
    house.bring()
    for group in ("chat", "app", "worker", "tester"):
        with house.one.firm.login(group) as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
            con.execute("SELECT small FROM picture")
    with house.one.firm.login("loader") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("SELECT small FROM picture")


def test_what_is_wanted():
    assert what_to_see("Show me photos of a pool with a timber deck?") == "a pool with a timber deck"
    assert telling("show me photos of the Lakeview terrace") == ["lakeview", "terrace"]
    assert only_pictures("lobby ki photo dikhao") and only_pictures("Any renders of a glass facade?") and only_pictures("photos of the terrace")
    assert not only_pictures("What is the minimum size of a photo studio?") and not only_pictures("show me the setback rule")
    assert not only_pictures("Show me photos of the stair and tell me the minimum width")


def test_drawings_and_films_are_asked_for_by_their_kind():
    from forge_memory.search.pictures import kinds_wanted

    assert kinds_wanted("show me the drawing of the pump room") == ("drawing",) and what_to_see("show me drawings of the pump room") == "pump room"
    assert kinds_wanted("find the revit model of the lake villa") == ("model",) and kinds_wanted("site ki video dikhao") == ("video",)
    assert kinds_wanted("photos of the model") == () and only_pictures("find the working plan of the lake villa")
    assert not only_pictures("show the rules for site plans") and not only_pictures("which drawings are required for a permit?")


def test_a_drawing_is_shown_only_when_drawings_are_wanted(house):
    house.bring()
    with admin(house.one.firm.settings, house.one.firm.database) as con:
        con.execute("UPDATE picture SET name = 'plan.dwg' WHERE name = 'IMG_2.jpg'")
        file = con.execute("SELECT hash FROM picture WHERE name = 'plan.dwg'").fetchone()[0]
    house.look()
    staff, stranger = house.person("user:1", "group:staff"), house.person("user:9")
    assert "plan.dwg" not in _names(house.finder.find([staff], "red photos")) and _names(house.finder.find([staff], "show me red drawings")) == {"plan.dwg"}
    assert house.finder.find([staff], "find green drawings", files=[file])[0].name == "plan.dwg" and house.finder.find([stranger], "find green drawings", files=[file]) == []

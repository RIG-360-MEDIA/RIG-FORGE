"""Drawings, models and films: the words and the preview inside them, with the same closed doors as documents."""

from __future__ import annotations

import base64
import io
import json
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

pytest.importorskip("PIL")
for name in ("docx", "openpyxl", "pptx", "forge_ingest", "qdrant_client"):
    pytest.importorskip(name)

from PIL import Image, ImageDraw  # noqa: E402

from forge_memory.office import inside, insides, insides_there, names, pictures  # noqa: E402
from forge_memory.office.listing import Entry, Job  # noqa: E402
from test_office_load import Loader, one  # noqa: E402, F401


def shown(wide: int = 180, high: int = 90, blank: bool = False) -> bytes:
    out, picture = io.BytesIO(), Image.new("RGB", (wide, high), "white")
    if not blank:
        ImageDraw.Draw(picture).rectangle((20, 20, 90, 70), outline="black", fill=(120, 60, 60))
    picture.save(out, "PNG")
    return out.getvalue()


def bits_of(*texts: str) -> bytes:
    """Texts as an old drawing holds them: two bits, the length, the letters; not at the start of a byte."""
    line = "101"
    for text in texts:
        line += "01" + f"{len(text):08b}" + "".join(f"{ord(letter):08b}" for letter in text) + "10110"
    line += "0" * (-len(line) % 8)
    return int(line, 2).to_bytes(len(line) // 8, "big")


def drawing(*texts: str, picture: bytes | None = None) -> bytes:
    head = bytearray(b"AC1015" + b"\0" * 122)
    body = picture if picture is not None else shown()
    struct.pack_into("<i", head, 13, 128)
    table = inside.SENTINEL + struct.pack("<i", 0) + bytes([1]) + struct.pack("<Bii", 6, 128 + 30, len(body))
    return bytes(head) + table.ljust(30, b"\0") + body + b"\0" * 600 + bits_of(*texts) + b"\0" * 64


@pytest.fixture(scope="module")
def library(tmp_path_factory):
    if not shutil.which("cc"):
        pytest.skip("no compiler here")
    made = tmp_path_factory.mktemp("lib") / "dwgtext.so"
    subprocess.run(["cc", "-O1", "-shared", "-fPIC", "-fsanitize=undefined", "-fno-sanitize-recover", "-static-libubsan", "-o", str(made), str(Path(inside.__file__).with_name("dwgtext.c"))], check=False)
    if not made.exists():
        subprocess.run(["cc", "-O2", "-shared", "-fPIC", "-o", str(made), str(Path(inside.__file__).with_name("dwgtext.c"))], check=True)
    return made


@pytest.fixture
def reads_words(library, monkeypatch):
    monkeypatch.setenv("FORGE_DWGTEXT", str(library))
    inside._LIBRARY.clear()
    yield
    inside._LIBRARY.clear()


def test_a_drawing_gives_its_words_and_its_preview(reads_words):
    got = inside.look_inside("dwg", drawing("GROUND FLOOR PLAN", "MASTER BEDROOM", "AcDbStandardThing", "%%uLift lobby%%u", "12345"))
    assert got["words"] == ["GROUND FLOOR PLAN", "MASTER BEDROOM", "Lift lobby"] and got["facts"] == ["AutoCAD format 2000"]
    assert Image.open(io.BytesIO(base64.b64decode(got["small"]["small"]))).format == "JPEG"


def test_a_preview_that_shows_nothing_is_left_out_and_broken_files_only_say_so(reads_words):
    assert inside.look_inside("dwg", drawing("GROUND FLOOR PLAN", picture=shown(blank=True)))["small"] is None
    whole = drawing("GROUND FLOOR PLAN")
    for ending in ("dwg", "dxf", "rvt", "skp", "ifc", "3dm", "psd", "mp4"):
        for data in (b"", b"no such file at all", whole[:150], b"AC1032" + bytes(range(256)) * 9, b"AC1018" + b"\xff" * 5000):
            got = inside.look_inside(ending, data)
            assert set(got) in ({"problem"}, {"small", "words", "facts"})


def test_what_autocad_adds_is_taken_off_the_words():
    said = inside.telling([r"{\fArial|b0;\H2.5;KITCHEN\P3.0 x 4.2}", "KITCHEN 3.0 x 4.2", "ANSI31", "A-WALL-PATT", "Railing - 800mm-V1-Elevation 1", "Railing - 800mm-V2-Elevation 1", "%<\\AcVar ViewScale>%", "C:\\x\\y.dwg"])
    assert said == ["KITCHEN 3.0 x 4.2", "Railing - 800mm"]


def test_sentences_stay_when_there_are_too_many_words():
    assert inside.telling([*(f"CODE{chr(65 + n)}A" for n in range(20)), "Provide water proofing below"], most=60)[-1] == "Provide water proofing below"


def test_copies_that_programs_keep_and_large_files_wait():
    jobs = [Job(Entry("one", path, size, 5), (), ("group:staff",)) for path, size in (
        ("/W/villa.rvt", 900), ("/W/villa.0003.rvt", 900), ("/W/a.dwg", 900), ("/W/huge.dwg", 9000), ("/W/page.indd", 900), ("/W/film.mp4", 900))]
    ready, counts = insides_there.chosen(jobs, 5000)
    assert {job.entry.name for job in ready} == {"villa.rvt", "a.dwg", "film.mp4"}
    assert counts["model", "a copy the program keeps"] == counts["drawing", "too large for now"] == counts["design", "not opened yet"] == 1


def test_a_text_that_stands_in_every_file_belongs_to_the_program(tmp_path):
    common = insides.Common(tmp_path / "common.json")
    common.held = {"model": {"files": 100, "words": {"uniclass code": 99, "villa of the lake": 1, "ground floor": 90}}}
    assert common.own("model", ("Uniclass Code", "Villa of the lake", "Ground floor")) == ["Villa of the lake", "Ground floor"]
    assert common.own("drawing", ("Uniclass Code",)) == ["Uniclass Code"]


@pytest.fixture
def bring(one, monkeypatch, reads_words):  # noqa: F811
    from forge_memory.db import admin

    with admin(one.firm.settings, one.firm.database) as con:
        con.execute("DELETE FROM picture")
    monkeypatch.setattr(insides.Settings, "from_env", staticmethod(lambda: one.firm.settings))

    def go() -> int:
        listed, ruled = one.files()
        words = ["--rules", str(ruled), "--list", str(listed)]
        assert names.main([one.firm.database, *words]) == 0
        out = one.drive.folder / "in"
        assert insides_there.main([*words, "--out", str(out), "--connector", one.drive.address, "--free-memory-mb", "1", "--free-disk-mb", "1"]) == 0
        return insides.main([one.firm.database, *words, "--packets", str(out), "--common", str(one.drive.folder / "common.json")])

    return go


def test_words_take_the_place_of_the_bare_name_and_closed_folders_stay_closed(one, bring, capsys):  # noqa: F811
    one.rules = [("/Board", "nobody"), ("/Accounts", ["user:11"])]
    one.put("/Work/Lake villa/plan.dwg", drawing("GROUND FLOOR PLAN", "ZEN MEDITATION COURT"))
    one.put("/Board/secret.dwg", drawing("SECRET PALACE PLAN", picture=shown(200)))
    one.put("/Accounts/safe.dwg", drawing("STRONG ROOM LAYOUT", picture=shown(220)))
    assert bring() == 0
    out = capsys.readouterr().out
    assert not any(word in out for word in ("Lake", "ZEN", "secret", "safe", "SECRET"))
    with one.firm.login("worker") as con:
        rows = dict(con.execute("SELECT i.title, string_agg(p.body, ' ') FROM item i JOIN item_version v ON v.item_id = i.id JOIN reading r ON r.hash = v.hash AND r.live JOIN piece p ON p.reading_id = r.id "
                                "WHERE i.title IN ('plan.dwg', 'secret.dwg', 'safe.dwg') AND v.id = (SELECT max(n.id) FROM item_version n WHERE n.item_id = i.id) GROUP BY 1").fetchall())
    assert "ZEN MEDITATION COURT" in rows["plan.dwg"] and "Folder: Work / Lake villa" in rows["plan.dwg"] and "secret.dwg" not in rows
    with one.firm.login("loader") as con:
        assert {row[0].rsplit("/", 1)[1] for row in con.execute("SELECT place FROM picture")} == {"plan.dwg", "safe.dwg"}
    with one.firm.login("worker") as con:
        for number, _ in con.execute("SELECT id, small FROM pictures_to_see(50)").fetchall():
            con.execute("SELECT picture_seen(%s, %s, 'm', FALSE)", (number, b"1234"))
        ids = [row[0] for row in con.execute("SELECT id FROM pictures_seen(0, 100)")]
    with one.firm.login("chat") as con:
        def sees(*who: str) -> set[str]:
            return {row[0] for row in con.execute("SELECT name FROM open_pictures(%s, %s)", (one.firm.make_pass(*who), ids))}

        assert sees("user:5", "group:staff") == {"plan.dwg"} and sees("user:11", "group:staff") == {"plan.dwg", "safe.dwg"} and sees("user:9") == set()


def test_long_word_lists_become_several_entries_that_can_be_read_alone():
    line = insides.Line(Entry("one", "/W/Lake villa/plan.dwg", 900, 5), (), ("group:staff",), "a" * 64, 5, None)
    cards = insides.told(insides.Inside(line, (), ("AutoCAD format 2013",), None), [f"Note {n}: provide water proofing below the slab" for n in range(400)])
    assert 3 < len(cards) < 7 and all(card.startswith("Drawing (AutoCAD): plan.dwg\nFolder: W / Lake villa") and len(card) <= insides.CARD + 100 for card in cards)
    assert len(insides.told(insides.Inside(line, (), (), None), [])) == 1


def test_the_picture_sweep_leaves_the_pictures_of_drawings(one, bring):  # noqa: F811
    one.put("/Work/Lake villa/plan2.dwg", drawing("TERRACE PLAN"))
    assert bring() == 0
    from forge_memory.office.listing import read_list, rights_of
    from forge_memory.office.rules import Rules

    listed, ruled = one.files()
    entries, _ = read_list(listed)
    with one.firm.login("loader") as con:
        assert pictures.sweep(con, rights_of(entries, Rules.read(ruled)), frozenset(entry.place for entry in entries)) == 0


def test_packets_that_lie_are_refused():
    good = {"entry": ["one", "/W/a.dwg", 5, 5], "others": [], "who": ["group:staff"], "hash": "a" * 64, "at": 5, "inside": {"small": None, "words": ["x"], "facts": []}}
    assert insides.check(good).words == ("x",)
    for change in ({"inside": {"words": ["x"]}}, {"inside": {"small": {"small": base64.b64encode(b"<script>").decode(), "wide": 5, "high": 5}, "words": [], "facts": []}},
                   {"entry": ["one", "/W/a.pdf", 5, 5]}, {"hash": "no"}, {"inside": {"small": None, "words": [5], "facts": []}},
                   {"inside": {"small": None, "words": ["half a letter \ud83d"], "facts": []}}, {"inside": {"small": None, "words": [], "facts": ["none \x00"]}}):
        with pytest.raises(insides.BadLine):
            insides.check(json.loads(json.dumps({**good, **change})))


def test_identity_papers_inside_a_drawing_never_come_in():
    line = insides.Line(Entry("one", "/W/Lake villa/scan.dwg", 900, 5), (), ("group:staff",), "a" * 64, 5, None)

    class Nobody:
        def __getattr__(self, name):
            raise AssertionError(f"nothing may be saved ({name})")

    found = insides.Inside(line, ("INCOME TAX DEPARTMENT", "GOVT. OF INDIA", "Permanent Account Number Card", "ABCPE1234F"), (), None)
    assert insides.save(Nobody(), found, insides.Common(Path("nowhere.json"))) == ("identity paper", "no picture")


def test_a_picture_that_would_start_another_program_is_not_opened():
    eps = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 400 400\n%%EndComments\nshowpage\n"
    assert inside.preview(eps) is None and "problem" in inside.shrink(eps)


def test_a_revit_file_says_what_can_not_be_told(monkeypatch) -> None:
    import sys
    import types

    from forge_memory.office import inside

    class Empty:
        def __init__(self, _) -> None: ...
        def __enter__(self) -> "Empty":
            return self
        def __exit__(self, *_) -> None: ...
        def exists(self, _) -> bool:
            return False
        def listdir(self) -> list:
            return []

    monkeypatch.setitem(sys.modules, "olefile", types.SimpleNamespace(OleFileIO=Empty))
    assert inside.rvt(b"")["facts"] == [inside.REVIT_LIMIT]

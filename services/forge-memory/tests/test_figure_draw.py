"""Figures drawn by lot for a person who does not see ours, and the count of what that person found. Papers and pages are made up."""

from __future__ import annotations

import csv
import json
from decimal import Decimal as D

import pytest
from made_town import Figures
from PIL import Image

from forge_memory.answer.ready import CASES
from forge_memory.db import admin
from forge_memory.figures.draw import DANGEROUS, EMPTY, INVENTED, MILDER, RIGHT, STRICTER, UNSURE, draw, key_of, question_of, score, verdict
from forge_memory.figures.subjects import FAR, FRONT, LEAST, MOST, PARKING

NO_RANGE = {"low": None, "high": None, "with_low": False, "with_high": False}


@pytest.fixture(scope="module")
def lib(settings, library) -> Figures:
    return Figures(settings, library)


@pytest.fixture
def city(lib, request, tmp_path) -> int:
    """A town whose one paper is a real file with one page, and a frame for its table."""
    import pypdfium2

    place = lib.place(f"City of {request.node.name[:60]}")
    paper, ids = lib.rulebook(place, "Drawn Rules")
    folder = tmp_path / "papers"
    folder.mkdir()
    doc = pypdfium2.PdfDocument.new()
    doc.new_page(200, 400)
    doc.save(folder / "a.pdf")
    with admin(lib.settings, lib.database) as con:
        con.execute("UPDATE original SET place = %s, media = 'pdf' WHERE hash = %s", (str(folder / "a.pdf"), paper))
        con.execute("UPDATE piece_place SET box = '{20,300,180,380}' WHERE piece_id = %s", (ids[-1],))
    lib.read(place=str(place))
    return place


def drawn(lib, tmp_path, city, name="lot", **more):
    out = tmp_path / name
    with lib.login("worker") as con:
        got = draw(con, out, [(tmp_path / "papers").resolve()], place=str(city), **more)
    return out, got, json.loads(key_of(out).read_text(encoding="utf-8")) if key_of(out).exists() else None


def test_the_folder_asks_and_does_not_tell(lib, city, tmp_path):
    out, got, key = drawn(lib, tmp_path, city)
    assert got == (6, 0) and len(key["figures"]) == 6 and not key_of(out).is_relative_to(out)
    with (out / "sheet.csv").open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file))
    assert [row["figure on the page"] for row in rows] == [""] * 6
    asked = {one["printed"]: one["question"] for one in key["figures"]}
    assert "Rear gap (setback), at least how much? for this use: residential; plot above 100 up to 200 sq m" in asked["1.2"] and "1.2" not in asked["1.2"]
    page = (out / "look.html").read_text(encoding="utf-8")
    assert "Drawn Rules" not in page and "4.5" not in page and page.count("<img") == 6


def test_the_frame_lies_around_the_passage(lib, city, tmp_path):
    """The box of the PDF counts from the lower left corner: 300 to 380 of 400 is the top of the page."""
    out, _, _ = drawn(lib, tmp_path, city)
    with Image.open(out / "pages" / "001-1.png") as image:
        red = [y for y in range(image.height) if image.getpixel((image.width // 2, y)) == (200, 40, 40)]
        assert red and max(red) < image.height * 0.3


def test_the_same_seed_draws_the_same_and_another_one_another_lot(lib, city, tmp_path):
    first, again, other = (drawn(lib, tmp_path, city, name, seed=seed, count=3)[2] for name, seed in (("a", "1"), ("b", "1"), ("c", "2")))
    assert first["figures"] == again["figures"] and len(first["figures"]) == 3
    assert any([one["fact"] for one in drawn(lib, tmp_path, city, f"d{seed}", seed=str(seed), count=3)[2]["figures"]] != [one["fact"] for one in first["figures"]] for seed in range(3, 7)) or first != other


def test_a_page_from_elsewhere_is_never_shown_and_a_filled_sheet_never_lost(lib, city, tmp_path):
    out, got, _ = drawn(lib, tmp_path, city)
    with pytest.raises(FileExistsError):
        drawn(lib, tmp_path, city)
    with lib.login("worker") as con:
        assert draw(con, tmp_path / "none", [tmp_path / "another folder"], place=str(city)) == (0, 6)


def entry(type_id=FRONT, num="3", unit="m", direction=LEAST):
    return {"type": type_id, "num": num, "unit": unit, "direction": direction}


@pytest.mark.parametrize(("one", "figure", "unit", "want"), [
    (entry(), "3", "", RIGHT), (entry(), "3.0 m", "", RIGHT), (entry(), "३", "", RIGHT), (entry(num="10", unit="ft"), "3.05", "m", RIGHT), (entry(), "3000", "mm", RIGHT),
    (entry(), "4.5", "", MILDER), (entry(), "1.5", "", STRICTER), (entry(FAR, "2", "ratio", MOST), "1.5", "", MILDER), (entry(FAR, "2", "ratio", MOST), "2.5", "", STRICTER),
    (entry(FAR, "225", "percent", MOST), "2.25", "", RIGHT), (entry(FAR, "1.5", "ratio", MOST), "150", "", RIGHT), (entry(PARKING, "1.5", "ecs"), "1.5", "ECS", RIGHT),
    (entry(num="0"), "0", "", RIGHT), (entry(num="0"), "3", "", MILDER), (entry(), "none", "", INVENTED), (entry(), "?", "", UNSURE), (entry(), "3 or 4", "", UNSURE), (entry(), "", "", EMPTY)])
def test_our_figure_against_that_of_the_person(one, figure, unit, want):
    assert verdict(one, figure, unit) == want


def filled(tmp_path, answers, count=100):
    folder = tmp_path / "lot"
    folder.mkdir()
    key_of(folder).write_text(json.dumps({"figures": [entry() | {"number": n, "printed": "3", "question": "how much?"} for n in range(1, count + 1)]}), encoding="utf-8")
    with (folder / "sheet.csv").open("w", encoding="utf-8-sig", newline="") as file:
        sheet = csv.writer(file)
        sheet.writerow(["number", "question", "figure on the page", "unit", "remark"])
        sheet.writerows([n, "how much?", answers.get(n, "3"), "", ""] for n in range(1, count + 1))
    return folder


@pytest.mark.parametrize(("answers", "count", "passed"), [
    ({}, 100, True), (dict.fromkeys(range(1, 6), "2"), 100, True), (dict.fromkeys(range(1, 7), "2"), 100, False),  # 95 right, 94 right
    ({7: "4"}, 100, False), ({7: "none"}, 100, False), ({7: ""}, 100, False), ({}, 99, False)])  # one dangerous, one invented, one not answered, too few
def test_the_trial_is_passed_with_95_right_and_no_dangerous_one(tmp_path, answers, count, passed):
    lines, got = score(filled(tmp_path, answers, count))
    assert got is passed and lines[-1].startswith("PASSED" if passed else "NOT PASSED")


def test_a_question_names_every_condition():
    ranges = [{**NO_RANGE, "low": D(9), "high": D(12), "with_high": True} if name == "road" else {**NO_RANGE, "high": D(3)} if name == "floors" else NO_RANGE for name in CASES]
    asked = question_of(PARKING, LEAST, "old_new=new;use=not residential;zone=commercial;per=100 sq m of floor area", ranges, D(100), "sq m of floor area")
    assert asked == "Parking, at least how much, counted per 100 sq m of floor area? for every use but residential; in a commercial zone; new buildings; road above 9 up to 12 m; storeys below 3"
    assert len(DANGEROUS) == 2 and "Without bought" in question_of(FAR, MOST, "kind=basic", [NO_RANGE] * len(CASES), None, "")

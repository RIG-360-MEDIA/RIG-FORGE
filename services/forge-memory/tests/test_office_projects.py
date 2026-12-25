"""Which project a file belongs to, and which of its versions is the newest. All names are made up."""

from __future__ import annotations

from datetime import date

from forge_memory.office.projects import FileSeen, Project, read_projects, vote
from forge_memory.office.versions import Saving, newest_of

PROJECTS = [Project("app:1", "Lake Villa for Verma", codes=("LV-01",), client="Asha Verma", town="Gurugram", plot="45"),
            Project("app:2", "Hill Tower", codes=("HT-07",), client="Ravi Sethi", town="Shimla", plot="9")]


def seen(n: int, folders: str, name: str = "a.pdf", text: str = "", **more) -> FileSeen:
    return FileSeen(n, "one", tuple(folders.split("/")), name, text, **more)


def refs(result, n: int) -> set[str]:
    return {tie.ref for tie in result.ties.get(n, ())}


def test_a_folder_with_the_name_ties_everything_under_it():
    result = vote([seen(1, "Work/Lake Villa/Drawings"), seen(2, "Work/LV-01 old"), seen(3, "Work/Office forms")], PROJECTS)
    assert refs(result, 1) == {"app:1"} and refs(result, 2) == {"app:1"} and refs(result, 3) == set()
    assert result.ties[1][0].source == "folder" and result.ties[1][0].sure >= 0.8 and not result.decisions


def test_a_client_or_plot_alone_in_a_folder_without_name_is_only_a_guess():
    result = vote([seen(1, "Work/misc", client="Asha Verma"), seen(2, "Work/misc", site="Plot No. 9, Shimla")], PROJECTS[:1])
    assert refs(result, 1) == {"app:1"} and result.ties[1][0].sure < 0.8 and refs(result, 2) == set()


def test_folder_against_the_title_blocks_is_one_decision_for_the_whole_folder():
    files = [seen(n, "Work/Lake Villa/Set", site="Hill Tower, Plot No. 9, Shimla", project_line="Hill Tower") for n in range(1, 6)]
    result = vote(files, PROJECTS)
    assert not result.ties and len(result.decisions) == 1
    one = result.decisions[0]
    assert one.folder == "one/Work/Lake Villa" and set(one.candidates) == {"app:1", "app:2"} and one.files == 5


def test_an_answer_counts_for_the_whole_folder():
    files = [seen(n, "Work/Lake Villa/Set", project_line="Hill Tower") for n in range(1, 6)]
    result = vote(files, PROJECTS, answers={"one/Work/Lake Villa": {"refs": ["app:2"]}})
    assert refs(result, 1) == {"app:2"} and result.ties[1][0].source == "a person" and not result.decisions
    result = vote(files, PROJECTS, answers={"one/Work/Lake Villa": {"refs": []}})
    assert not result.ties and not result.decisions


def test_one_file_may_belong_to_two_projects_or_to_none():
    result = vote([seen(1, "Work/Common letters", "LV-01 and HT-07 fee.pdf"), seen(2, "Work/Common letters", "leave form.pdf")], PROJECTS)
    assert refs(result, 1) == {"app:1", "app:2"} and refs(result, 2) == set()


def test_a_general_word_does_not_tie():
    result = vote([seen(1, "Work/Villa ideas"), seen(2, "Work/Tower references")], PROJECTS)
    assert not result.ties


def test_the_list_from_the_app_is_checked():
    good = read_projects({"version": 1, "projects": [{"ref": "app:3", "name": "River House", "who": ["group:staff"]}]})
    assert good[0].name == "River House" and good[0].who == ("group:staff",)
    for bad in ({"version": 2, "projects": []}, {"version": 1, "projects": [{"ref": "drive:x", "name": "A"}]}, {"version": 1, "projects": [{"ref": "app:1"}]}):
        try:
            read_projects(bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def saving(n: int, name: str, day: int, folders: str = "Work/Lake Villa", **more) -> Saving:
    return Saving(n, "one", tuple(folders.split("/")), name, "drawing", date(2024, 1, day), **more)


def test_the_highest_revision_is_the_newest():
    found = newest_of([saving(1, "ground plan R1.dwg", 20), saving(2, "ground plan R3.dwg", 5), saving(3, "ground plan R2.dwg", 9), saving(4, "roof plan.dwg", 2)])
    assert found[2].newest and found[2].sure >= 0.7 and not found[1].newest and found[1].group == found[2].group and 4 not in found


def test_without_a_revision_the_date_of_the_file_decides_and_is_a_guess():
    found = newest_of([saving(1, "site plan.dwg", 3), saving(2, "site plan (1).dwg", 8), saving(3, "site plan.0003.dwg", 4, "Work/Lake Villa/old")])
    assert found[2].newest and not found[1].newest and not found[3].newest and found[2].sure < 0.8


def test_dates_in_the_name_and_different_kinds_of_file():
    found = newest_of([saving(1, "plan 03-01-2024.dwg", 9), saving(2, "plan 05-01-2024.dwg", 2), saving(3, "plan 05-01-2024.pdf", 2)])
    assert found[2].newest and found[2].sure >= 0.8 and 3 not in found


def test_camera_names_are_never_versions():
    assert not newest_of([saving(1, "IMG_0001.jpg", 1), saving(2, "IMG_0002.jpg", 2), saving(3, "1.dwg", 1), saving(4, "2.dwg", 2)])

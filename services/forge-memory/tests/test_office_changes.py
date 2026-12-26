"""What counts as new, changed and gone on the drive, the lock and the status file. No database is needed. All names are made up."""

from __future__ import annotations

import json
from collections import Counter

import pytest

from forge_memory.office.drive_changes import Connector, compare, confirm, unseen
from forge_memory.office.listing import Entry


def e(path: str, size: int = 10, when: int = 1000, server: str = "one") -> Entry:
    return Entry(server, path, size, when)


def held(*entries: Entry) -> dict[str, Entry]:
    return {one.place: one for one in entries}


def test_new_changed_and_missing_are_told_apart():
    found = compare(held(e("/a/old.pdf"), e("/a/same.pdf"), e("/a/went.pdf")),
                    {"one": [e("/a/old.pdf", when=2000), e("/a/same.pdf"), e("/a/fresh.pdf")]})
    assert [x.path for x in found.new] == ["/a/fresh.pdf"]
    assert [x.path for x in found.changed] == ["/a/old.pdf"]
    assert [x.path for x in found.missing] == ["/a/went.pdf"]


def test_a_drive_without_a_list_loses_nothing():
    assert compare(held(e("/a/x.pdf", server="two")), {"one": []}).missing == []


def test_a_list_that_is_cut_off_loses_nothing():
    before = held(*(e(f"/a/{n}.pdf") for n in range(100)))
    found = compare(before, {"one": [e("/a/0.pdf")]})
    assert found.missing == [] and found.short == ["one"]


def test_what_the_index_never_shows_is_not_missing():
    deep = e("/" + "/".join("abcdefghij") + "/x.pdf")
    assert unseen(deep) and unseen(e("/Old backup/x.pdf")) and not unseen(e("/a/x.pdf"))
    assert compare(held(deep), {"one": []}).missing == []


def test_a_file_is_gone_only_when_its_folder_says_so():
    there = {("one", "/a"): {"here.pdf": False}, ("one", "/"): {"a": True}}
    gone = confirm([e("/a/here.pdf"), e("/a/went.pdf"), e("/b/x.pdf")], lambda s, p: there.get((s, p)))
    assert [x.path for x in gone] == ["/a/went.pdf", "/b/x.pdf"]  # /b is not in the root any more


def test_nothing_is_gone_when_the_drive_does_not_answer_or_is_empty():
    assert confirm([e("/a/x.pdf")], lambda s, p: None) == []
    assert confirm([e(f"/a/{n}.pdf") for n in range(50)], lambda s, p: {}) == []


def test_only_a_connector_on_this_computer_is_asked():
    with pytest.raises(ValueError):
        Connector("http://10.0.0.1:8787")


def test_the_lock_the_log_line_and_the_status(tmp_path):
    intake = pytest.importorskip("forge_memory.office.intake")
    with intake.only_one(tmp_path / "lock"), pytest.raises(intake.Busy), intake.only_one(tmp_path / "lock"):
        pass
    intake.report(tmp_path, Counter(seen=5, taken=2, failed=1), 3.0, "")
    intake.report(tmp_path, Counter(), 1.0, "RuntimeError")
    status = json.loads((tmp_path / "status.json").read_text("utf8"))
    assert status["ok"] is False and status["last_good_run"] and status["error"] == "RuntimeError"
    first = (tmp_path / "intake.log").read_text("utf8").splitlines()[0]
    assert "failed=1" in first and "seen=5" in first and "taken=2" in first


def test_the_connector_of_a_made_up_drive_is_understood(tmp_path):
    made = pytest.importorskip("made_drive")
    drive = made.Drive(tmp_path)
    try:
        drive.put("/a/x.pdf", b"123")
        drive.put("/a/deep/y.txt", b"1")
        connector = Connector(drive.address)
        assert connector.servers() == ["one"]
        assert sorted((x.path, x.size) for x in connector.files("one")) == [("/a/deep/y.txt", 1), ("/a/x.pdf", 3)]
        assert connector.folder("one", "/a") == {"x.pdf": False, "deep": True}
        assert connector.folder("one", "/gone") is None
    finally:
        drive.close()


def test_the_newest_are_taken_first_and_the_rest_waits():
    intake = pytest.importorskip("forge_memory.office.intake")
    from forge_memory.office.drive_changes import Changes
    from forge_memory.office.rules import Rules

    new = [e("/a/old.pdf", 1, 100), e("/a/new.pdf", 2, 300), e("/a/mid.pdf", 3, 200), e("/shut/x.pdf", 4, 400), e("/a/broken.pdf", 5, 500)]
    rules = Rules(("group:staff",), {("one", ("shut",)): ()})
    take, idle, left = intake.pick(held(*new), Changes(new=new), rules, {"one/a/broken.pdf": 3}, 2)
    assert [x.path for x in take] == ["/a/new.pdf", "/a/mid.pdf"] and left == 1
    assert sorted(x.path for x in idle) == ["/a/broken.pdf", "/shut/x.pdf"]

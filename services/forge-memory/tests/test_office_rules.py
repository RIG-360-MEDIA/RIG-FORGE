"""Which folder is open for whom, which files are left out, and which of several copies is taken. No database is needed for this."""

from __future__ import annotations

import json

import pytest

pytest.importorskip("forge_ingest")

from forge_memory.office import identity  # noqa: E402
from forge_memory.office.listing import BadList, Entry, plan, read_list, rights_of  # noqa: E402
from forge_memory.office.rules import Rules, RulesError, stricter, strictest  # noqa: E402

STAFF = ("group:staff",)


def rules(*given: tuple[str, object], default: object = ["group:staff"], server: str = "one", tmp=None) -> Rules:  # noqa: B006
    file = tmp / "rules.json"
    file.write_text(json.dumps({"default": default, "rules": [{"server": server, "prefix": prefix, "who": who} for prefix, who in given]}), encoding="utf8")
    return Rules.read(file)


def entry(path: str, size: int = 10, modified: int = 1_700_000_000, server: str = "one") -> Entry:
    return Entry(server, path, size, modified)


def test_the_nearest_folder_decides(tmp_path):
    got = rules(("/A", "nobody"), ("/A/Open", ["group:staff"]), ("/A/Open/Board", ["user:1"]), tmp=tmp_path)
    assert got.who("one", "/A/x.pdf") == ()
    assert got.who("one", "/A/Open/x.pdf") == STAFF
    assert got.who("one", "/A/Open/Board/deep/x.pdf") == ("user:1",)
    assert got.who("one", "/B/x.pdf") == STAFF


def test_the_beginning_of_a_name_is_not_the_folder(tmp_path):
    got = rules(("/A", "nobody"), ("/Accounts/", "nobody"), tmp=tmp_path)
    assert got.who("one", "/AB/x.pdf") == STAFF and got.who("one", "/Accounts 2/x.pdf") == STAFF
    assert got.who("one", "/A") == () and got.who("one", "/Accounts/x.pdf") == ()


def test_case_slashes_and_accents_do_not_open_a_folder(tmp_path):
    got = rules(("\\Private\\Cafe\u0301", "nobody"), tmp=tmp_path)
    for path in ("/PRIVATE/CAFÉ/x.pdf", "/private//café/x.pdf", "\\private\\café\\x.pdf"):
        assert got.who("ONE", path) == ()
    assert got.who("two", "/private/café/x.pdf") == STAFF


def test_a_closed_drive_opens_only_what_is_named(tmp_path):
    got = rules(("/Open", ["group:staff"]), default="nobody", tmp=tmp_path)
    assert got.who("one", "/x.pdf") == () and got.who("one", "/Open/x.pdf") == STAFF and got.who("new", "/Open/x.pdf") == ()


@pytest.mark.parametrize("text", [
    "", "{", "[]", '{"rules": []}', '{"default": [], "rules": []}', '{"default": "everybody", "rules": []}', '{"default": ["staff"], "rules": []}',
    '{"default": "nobody", "rules": [{"server": "one", "prefix": "A", "who": "nobody"}]}', '{"default": "nobody", "rules": [{"server": "one", "prefix": "/A"}]}',
    '{"default": "nobody", "rules": [{"server": "one", "prefix": "/A/../B", "who": "nobody"}]}', '{"default": "nobody", "rules": [], "more": 1}',
    '{"default": "nobody", "rules": [{"server": "one", "prefix": "/A", "who": "nobody"}, {"server": "ONE", "prefix": "/a/", "who": ["user:1"]}]}'])
def test_a_wrong_file_gives_no_rules_at_all(tmp_path, text):
    file = tmp_path / "rules.json"
    file.write_text(text, encoding="utf8")
    with pytest.raises(RulesError):
        Rules.read(file)
    with pytest.raises(RulesError):
        Rules.read(tmp_path / "missing.json")


def test_rules_that_fit_no_file_are_told_by_number(tmp_path):
    got = rules(("/Accounts", "nobody"), ("/Acounts old", "nobody"), tmp=tmp_path)
    assert got.unused([("one", "/accounts/a.pdf")]) == [2]


def test_the_stricter_of_two_rules_wins():
    assert stricter(STAFF, ()) == () and stricter((), ("user:1",)) == ()
    assert stricter(STAFF, ("user:1",)) == ("user:1",) and stricter(("user:1",), STAFF) == ("user:1",)
    assert stricter(STAFF, ("group:everyone",)) == STAFF
    assert stricter(("user:1", "user:2"), ("user:2", "user:3")) == ("user:2",)
    assert stricter(("user:1",), ("user:2",)) == ()
    assert strictest([STAFF, ("user:1", "user:2"), ("user:2",)]) == ("user:2",) and strictest([]) == ()


def test_a_copy_in_a_closed_folder_closes_the_open_one(tmp_path):
    got = rules(("/Closed", "nobody"), ("/Board", ["user:1"]), tmp=tmp_path)
    files = [entry("/Open/pay.pdf"), entry("/Closed/PAY.pdf"), entry("/Open/plan.pdf"), entry("/Board/plan.pdf"), entry("/Open/pay.pdf", 11)]
    jobs, counts = plan(files, got)
    assert {(job.entry.path, job.entry.size): job.who for job in jobs} == {("/Open/plan.pdf", 10): ("user:1",), ("/Open/pay.pdf", 11): STAFF}
    assert counts["pdf", "closed folder"] == 2 and counts["pdf", "copy of another file"] == 1
    rights = rights_of(files, got)
    assert rights.who("one", "/Open/pay.pdf") == () and rights.who("one", "/Open/plan.pdf") == ("user:1",)


def test_a_closed_copy_in_a_software_folder_counts_too(tmp_path):
    got = rules(("/Closed", "nobody"), tmp=tmp_path)
    assert plan([entry("/Open/a.pdf"), entry("/Closed/Setup/a.pdf")], got)[0] == []


def test_the_clearest_place_is_kept_and_the_others_are_remembered(tmp_path):
    jobs, _ = plan([entry("/Backup/Villa/a.pdf"), entry("/Work/Villa/2024/a.pdf"), entry("/Old copy/a.pdf")], rules(tmp=tmp_path))
    assert jobs[0].entry.path == "/Work/Villa/2024/a.pdf"
    assert {other.path for other in jobs[0].others} == {"/Backup/Villa/a.pdf", "/Old copy/a.pdf"}


def test_software_and_unknown_kinds_are_left_out(tmp_path):
    jobs, counts = plan([entry("/Softwares/a.pdf"), entry("/x/node_modules/b.txt"), entry("/x/readme.txt"), entry("/x/~$c.docx"), entry("/x/d.dwg"),
                         entry("/x/e.pdf", 0), entry("/x/f.pdf")], rules(tmp=tmp_path))
    assert [job.entry.path for job in jobs] == ["/x/f.pdf"]
    assert sum(n for (_, why), n in counts.items() if why == "software or library") == 4 and counts["pdf", "empty file"] == 1


def test_newest_first_and_small_before_huge(tmp_path):
    jobs, _ = plan([entry("/a.pdf", 10, 100), entry("/b.pdf", 90_000_000, 900), entry("/c.pdf", 10, 500)], rules(tmp=tmp_path))
    assert [job.entry.path for job in jobs] == ["/c.pdf", "/a.pdf", "/b.pdf"]


def test_the_list_is_read_with_care(tmp_path):
    file = tmp_path / "list.jsonl"
    good = [["one", "/a.pdf", 5, 1_700_000_000], ["one", "/b.pdf", 5, "2024-05-01T10:00:00Z"], ["one", "/c.pdf", 5, 1_700_000_000_000.0]]
    bad = [["one", "/Open/../Closed/a.pdf", 5, 1], ["one", "a.pdf", 5, 1], ["one", "/a.pdf", -1, 1], ["o/ne", "/a.pdf", 5, 1], ["one", "/a.pdf", 5]]
    file.write_text("\n".join(json.dumps(row) for row in good + bad) + "\n{broken", encoding="utf8")
    entries, wrong = read_list(file)
    assert [e.path for e in entries] == ["/a.pdf", "/b.pdf", "/c.pdf"] and wrong == 6
    assert entries[0].modified == entries[2].modified == 1_700_000_000
    file.write_text("")
    with pytest.raises(BadList):
        read_list(file)


@pytest.mark.parametrize("path", ["/People/A Person/PAN.pdf", "/x/my_pan_card.jpg.pdf", "/Passport copies/scan001.pdf", "/x/Driving Licence.pdf", "/x/aadhar_front.pdf",
                                  "/x/Bank Statement June.pdf", "/x/cancelled_cheque.pdf", "/x/ITR_2024.pdf", "/x/voter-id.pdf"])
def test_identity_papers_are_known_by_name(path):
    assert identity.by_name(path)


@pytest.mark.parametrize("path", ["/x/Panel layout.pdf", "/x/Company profile.pdf", "/x/Pancras site.pdf", "/x/Giradhara villa.pdf", "/x/licence fee rules.pdf"])
def test_ordinary_names_are_no_identity_papers(path):
    assert not identity.by_name(path)


def test_identity_papers_are_known_by_their_words():
    assert identity.by_words("INCOME TAX DEPARTMENT\nPermanent Account Number\nABCPK1234L")
    assert identity.by_words("UNION OF INDIA\nDRIVING LICENCE\nNo. DL-99 2001 1234567")
    assert not identity.by_words("The contractor quotes his permanent account number in every bill.")
    pages = ["Tender page"] * 9 + ["Income Tax Department\nPermanent Account Number ABCPK1234L"]
    assert identity.look(pages) == (False, {9}) and identity.look(pages[8:]) == (True, {1})


@pytest.mark.parametrize("path, private", [
    ("/Office/Salary 2024.xlsx", True), ("/Office/PAY_SLIP march.pdf", True), ("/Site/wifi passwords.txt", True), ("/HR/Resume_A.pdf", True),
    ("/HR/Appointment Letter.docx", True), ("/Hotel/passenger lift.pdf", False), ("/Hotel/wages and rates analysis.xlsx", False),
    ("/Mall/bypass road.pdf", False), ("/Hotel/payment schedule.pdf", False), ("/Mall/presumed loads.pdf", False),
])
def test_papers_about_pay_keys_and_applications_are_left_out_everywhere(path, private):
    from forge_memory.office.identity import by_name

    assert by_name(path) is private

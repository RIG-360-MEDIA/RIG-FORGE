"""A place that a reading model proposes counts only when the pages prove it, and it survives a new reading of the paper. All papers are made up."""

from __future__ import annotations

import json
from types import SimpleNamespace

import psycopg
import pytest

from forge_memory.read import settle_ties
from forge_memory.read.links import write
from test_links import Linked
from test_paper_cards import part


@pytest.fixture(scope="module")
def lib(settings, library) -> Linked:
    return Linked(settings, library)


@pytest.fixture(scope="module")
def town(lib, settings):
    """Rule 7 stands twice in the main text, once in the body and once in a list behind it: by its number alone nobody can say which one is meant."""
    place, family = lib.place("Settle city"), "Settle City Building Rules"
    main, m = lib.written(("clause", "7", "7. Stairs", "7. Stairs.- Every staircase shall have a clear width of one metre and a landing at every floor."),
                          ("clause", "8", "8. Lifts", "8. Lifts.- A building of more than four floors shall have a passenger lift."), ("clause", "9", "9. Fees", "9. Fees.- The fee is paid first."))
    change, c = lib.written(("clause", "1", "", "1. In the Settle City Building Rules, in rule 7, for the words \"a clear width of one metre\", the words \"a clear width of two metres\" shall be substituted."),
                            ("clause", "2", "", "2. In rule 8, the words \"goods lift\" shall be inserted at the end."))
    lib.sort(main, part(place, family, "main", "2017-01-01", 3))
    lib.sort(change, part(place, family, "change", "2020-01-01", 2))
    write(settings, lib.database, [main, change])
    return SimpleNamespace(place=place, main=main, change=change, m=m, c=c, settings=settings)


def ties(lib, piece):
    with lib.login("worker") as con:
        return con.execute("SELECT t.number, t.certain, t.how, array_agg(o.to_piece ORDER BY o.to_piece) FROM change_tie t JOIN change_tie_to o ON o.tie_id = t.id WHERE t.piece_id = %s GROUP BY 1, 2, 3", (piece,)).fetchall()


def answers(path, said, **more):
    """The same choice in both orders; said: number of the instruction -> (opening of the passage that is chosen, quoted words, how the paper names the rule)."""
    lines = []
    for asked in map(json.loads, path.read_text(encoding="utf8").splitlines()):
        opens, old, named = said[asked["number"]]
        pick = next((n for n, p in enumerate(asked["passages"]) if opens and opens in p["opens"]), None)
        for cond, order in asked["orders"].items():
            letter = "none" if pick is None else chr(65 + order.index(pick))
            lines.append({"id": asked["id"], "cond": cond, "said": {"answer": letter, "place_words": f"in rule {asked['number']}", "old_words": old, "action": "replace", "new_words": "", "rule_named": named, "why": "", **more}})
    out = path.with_name("answers.jsonl")
    out.write_text("\n".join(map(json.dumps, lines)), encoding="utf8")
    return out


GOOD = {"7": ("7stairs", "a clear width of one metre", "Settle City Building Rules"), "8": ("8lifts", "8. Lifts", "Settle City Building Rules")}


def run(lib, town, folder, said, **more):
    questions, out = folder / "questions.jsonl", folder / "settled.jsonl"
    with lib.login("worker") as con:
        settle_ties.ask(con, questions, [town.change[:12]], 0, "all")
        settle_ties.judge_all(con, questions, answers(questions, said, **more), out)
    return {line["number"]: line for line in map(json.loads, out.read_text(encoding="utf8").splitlines())}


def keep(lib, lines, by):
    with lib.login("worker") as con:
        for line in lines.values():
            if line["how"]:
                con.execute("INSERT INTO tie_read (hash, name, result, by_whom) VALUES (%s, %s, %s, %s)", (line["paper"], line["id"], json.dumps(line), by))


def test_words_and_numbers_on_the_pages_prove_a_place(lib, town, tmp_path):
    lines = run(lib, town, tmp_path, GOOD)
    assert (lines["7"]["how"], lines["8"]["how"]) == ("read|words", "read|number") and lines["7"]["was"]["how"]
    keep(lib, lines, "reader one")
    write(town.settings, lib.database, [town.change])
    assert ties(lib, town.c[0]) == [("7", True, "read|words", [town.m[0]])] and ties(lib, town.c[1]) == [("8", True, "read|number", [town.m[1]])]


@pytest.mark.parametrize(("change", "why"), [
    ({"7": ("7stairs", "a clear width of one metre", "Settle City Building Rules, 2011")}, "another rule or edition"),
    ({"7": ("7stairs", "a clear width of nine metres", "Settle City Building Rules")}, "do not stand in the passage"),
    ({"7": ("7stairs", "7. Stairs", "Another Town Fire Rules")}, "another rule or edition"),
])
def test_what_the_pages_do_not_show_is_not_taken(lib, town, tmp_path, change, why):
    line = run(lib, town, tmp_path, {**GOOD, **change})["7"]
    assert not line["how"].startswith("read|w") and why in line["why"]


def test_two_different_answers_settle_nothing(lib, town, tmp_path):
    questions = tmp_path / "questions.jsonl"
    with lib.login("worker") as con:
        settle_ties.ask(con, questions, [town.change[:12]], 0, "all")
    asked = json.loads(questions.read_text(encoding="utf8").splitlines()[0])
    assert settle_ties.chosen(asked, {"one": {"answer": "A"}, "two": {"answer": "A"}}) is None, "A is another passage in the other order"
    assert settle_ties.chosen(asked, {"one": {"answer": "none"}, "two": {"answer": "None."}}) == -1 and settle_ties.chosen(asked, {"one": {"answer": "A"}}) is None


def test_none_twice_takes_the_certainty_and_leaves_the_tie(lib, town, tmp_path):
    with lib.login("worker") as con:
        con.execute("UPDATE tie_read SET dropped = TRUE")
    write(town.settings, lib.database, [town.change])
    before = {number: (certain, to) for number, certain, _, to in ties(lib, town.c[0]) + ties(lib, town.c[1])}
    lines = run(lib, town, tmp_path, {"7": ("", "", ""), "8": ("", "", "")})
    assert all((line["how"] == "read|doubted") == line["was"]["certain"] for line in lines.values())
    keep(lib, lines, "reader two")
    write(town.settings, lib.database, [town.change])
    after = {number: (certain, to) for number, certain, _, to in ties(lib, town.c[0]) + ties(lib, town.c[1])}
    assert {n: to for n, (_, to) in after.items()} == {n: to for n, (_, to) in before.items()} and not any(certain for certain, _ in after.values())


def test_the_later_text_of_an_earlier_change_is_the_place(lib, town, tmp_path):
    later, piece = lib.written(("clause", "1", "", "1. In the Settle City Building Rules, in rule 7, for the words \"a clear width of two metres\", the words \"a clear width of three metres\" shall be substituted."))
    lib.sort(later, part(town.place, "Settle City Building Rules", "change", "2022-01-01", 1))
    questions, out = tmp_path / "questions.jsonl", tmp_path / "settled.jsonl"
    with lib.login("worker") as con:
        settle_ties.ask(con, questions, [later[:12]], 0, "all")
        said = {"7": ("inthesettlecitybuildingrules", "a clear width of two metres", "Settle City Building Rules")}
        settle_ties.judge_all(con, questions, answers(questions, said), out)
    line = json.loads(out.read_text(encoding="utf8"))
    assert line["how"] == "read|words" and line["to"]["paper"] == town.change


def test_a_number_with_a_letter_behind_it_is_another_number():
    tie = lambda said, number: SimpleNamespace(said=said, label=SimpleNamespace(kind="clause", number=number))
    assert settle_ties._doubtful(tie("In regulation 3.5 (unclear)A of the Regulations", "3.5")) and settle_ties._doubtful(tie("In rule 26 (unclear), in", "26"))
    assert not settle_ties._doubtful(tie("In regulation 3.5 of the Regulations", "3.5")) and not settle_ties._doubtful(tie("In rule 58A,", "58a"))


def test_an_answer_that_proves_nothing_needs_no_second_question(lib, town, tmp_path):
    questions, ids = tmp_path / "questions.jsonl", tmp_path / "ids.txt"
    with lib.login("worker") as con:
        con.execute("UPDATE tie_read SET dropped = TRUE")
        settle_ties.ask(con, questions, [town.change[:12]], 0, "all")
        for said, wanted in ((GOOD, {"7", "8"}), ({**GOOD, "7": ("7stairs", "words that stand nowhere", "")}, {"8"})):
            assert settle_ties.second(con, questions, answers(questions, said), ids)[1] == 2
            assert wanted == {line.split("|")[2] for line in ids.read_text(encoding="utf8").splitlines()}


def test_a_new_reading_keeps_what_was_settled(lib, town, tmp_path):
    keep(lib, run(lib, town, tmp_path, GOOD), "reader three")
    with lib.login("worker") as con, con.transaction():
        reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '3', 1) RETURNING id", (town.change,)).fetchone()[0]
        con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text')", (reading,))
        new = con.execute("INSERT INTO piece (reading_id, seq, kind, body) VALUES (%s, 1, 'clause', %s) RETURNING id",
                          (reading, "In the Settle City Building Rules, in rule 7, for the words \"a clear width of one metre\", the words \"a clear width of two metres\" shall be substituted.")).fetchone()[0]
        con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, 1)", (new,))
        con.execute("SELECT use_reading(%s)", (reading,))
    write(town.settings, lib.database, [town.change])
    assert ties(lib, new) == [("7", True, "read|words", [town.m[0]])]


def test_nobody_deletes_or_rewrites_what_was_read(lib, town):
    for order in ("DELETE FROM tie_read", "UPDATE tie_read SET result = '{}'"):
        with lib.login("worker") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
            con.execute(order)

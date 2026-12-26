"""New papers by themselves: what is read first, which card they get, and when an older text is set aside."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402

pytest.importorskip("psycopg")
from forge_memory.read import newer  # noqa: E402


def label(letter, note="", status="final", by="AI read the deciding parts", state="Kerala"):
    return {"sha256": letter * 64, "status": status, "labelled_by": by, "state": state, "note": note}


def ids(letter):
    return letter * 8


RULES = {"Kerala": {"current": [
    {"topic": "Northtown", "name": "Northtown Building Rules, 2020", "number": "7", "date": "2020-01-02", "ids": [ids("a"), ids("b")], "covers": "Northtown; may be overtaken", "sure": "yes",
     "changes": [{"name": "First amendment", "date": "2021-03-04", "id": ids("c")}, {"name": "Clarification on lifts", "date": "2022", "id": ids("d")}]}],
    "replaced": [{"id": ids("e"), "name": "Old Rules", "replaced_by": "Northtown Building Rules, 2020", "by_id": ids("a"), "why": ""}]}}


def test_current_rules_are_read_first_and_guesses_wait():
    papers = [label("a"), label("c"), label("x"), label("y", by="program, no human check"), label("z", status="draft"), label("h")]
    sizes = {p["sha256"]: n for n, p in zip((900, 800, 5, 1, 1, 1), papers, strict=True)}
    got = newer.to_read(papers, RULES, held=[ids("h")], sizes=sizes, most=10)
    assert [p["sha256"][0] for p in got] == ["c", "a", "x"]
    assert len(newer.to_read(papers, RULES, held=[], sizes=sizes, most=1)) == 1


def test_a_paper_whose_file_is_not_here_is_not_tried():
    assert newer.to_read([label("a")], RULES, held=[], sizes={}, most=5) == []


def test_cards_from_the_list_of_current_rules():
    labels = {ids(x): label(x, note) for x, note in (("a", "Northtown Building Rules; 2020-01-02; new"), ("c", ""), ("d", "a letter; 2022-05-06; explains"))}
    rows, told = newer.rows_from_rules(labels, RULES, {})
    assert {k[0]: (r["role"], r["dated"], r["place"], r["law"]) for k, r in rows.items()} == {
        "a": ("main", "2020-01-02", "Northtown", "Northtown Building Rules, 2020"),
        "c": ("change", "2021-03-04", "Northtown", "Northtown Building Rules, 2020"),
        "d": ("notice", "2022-05-06", "Northtown", "Northtown Building Rules, 2020")}
    assert told == {ids("a"): ["About this rule: Northtown; may be overtaken."]}


def test_a_law_keeps_the_name_it_has_here():
    have = {ids("a"): {"law": "Building Rules of Northtown", "place": "North Town"}}
    rows, _ = newer.rows_from_rules({ids(x): label(x) for x in "abc"}, RULES, have)
    assert set(rows) == {ids("b"), ids("c")} and {r["law"] for r in rows.values()} == {"Building Rules of Northtown"} and {r["place"] for r in rows.values()} == {"North Town"}


def test_a_note_that_says_older_text_is_kept_in_the_card():
    note = f"OLDER TEXT: the newer one is Rules of 2020 ({ids('a')}). Newer edition held 2020-01-02. Old Rules; 2011-02-03; first."
    rows, _ = newer.rows_from_rules({ids("b"): label("b", note)}, {"K": {"current": [{**RULES["Kerala"]["current"][0], "date": ""}], "replaced": []}}, {})
    assert rows[ids("b")]["replaced_by"] == "Rules of 2020"


def test_an_old_text_is_set_aside_only_when_the_new_one_is_here():
    cards = {ids("e"): {"id": "e" * 10, "replaced_by": ""}}
    assert newer.overtaken(RULES, cards, held=[ids("e")]) == []
    assert newer.overtaken(RULES, cards, held=[ids("e"), ids("a")]) == [{"id": "e" * 10, "replaced_by": "Northtown Building Rules, 2020"}]
    assert cards[ids("e")]["replaced_by"] == ""


def test_a_rule_that_says_nothing_about_its_certainty_is_not_sure():
    rule = {k: v for k, v in RULES["Kerala"]["current"][0].items() if k != "sure"}
    rows, _ = newer.rows_from_rules({ids("a"): label("a")}, {"Kerala": {"current": [rule], "replaced": []}}, {})
    assert rows[ids("a")]["sure"] is False


@pytest.mark.parametrize(("topic", "place"), [("fire", ""), ("a new subject", ""), ("towns", "municipal areas"), ("Bikaner", "Bikaner")])
def test_only_a_town_is_a_place(topic, place):
    rule = {**RULES["Kerala"]["current"][0], "topic": topic}
    rows, _ = newer.rows_from_rules({ids("a"): label("a")}, {"Kerala": {"current": [rule], "replaced": []}}, {})
    assert rows[ids("a")]["place"] == place


def test_the_steps_after_the_cards_run_in_order_and_one_that_falls_over_is_told(tmp_path, monkeypatch):
    ran = []
    monkeypatch.setattr(newer, "_run", lambda *words: ran.append(words) or int("left_out" in words[0]))
    assert newer._after_cards("forge_law_x", tmp_path) == ["left out"]
    assert [words[0].rsplit(".", 1)[1] for words in ran] == ["links", "again", "left_out", "events"] and "events.jsonl" not in " ".join(ran[3])
    (tmp_path / "events.jsonl").write_text("")
    (tmp_path / "open-points.jsonl").write_text("")
    ran.clear()
    newer._after_cards("forge_law_x", tmp_path)
    assert len(ran) == 5 and str(tmp_path / "events.jsonl") in ran[3]

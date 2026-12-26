"""Pages read by a model with eyes: only what two readings agree on comes in, and a figure is sure only when a scan reader saw it as well."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

pytest.importorskip("forge_ingest")

from forge_memory.read import by_model, save  # noqa: E402
from forge_memory.read.by_model import agreed, answers, said_of, with_marks  # noqa: E402
from test_lost_pages import PAGES, entries, read_and_looked_at  # noqa: E402
from test_save_reading import lib, paper  # noqa: E402, F401

RULE = "6. Rear setback\n\n6.1 The rear setback shall not be less than 2.5 m for a plot up to 300 sq m."


def test_two_readings_that_agree_are_taken():
    assert said_of([RULE, RULE.replace("Rear setback\n", "Rear setbacks\n")])[2] == ""


@pytest.mark.parametrize(("texts", "why"), [
    ([RULE], "read only once"), (["EMPTY", "EMPTY."], "empty"), ([RULE, "EMPTY"], "one says empty"), (["- 4 -", "- 4 -"], "hardly a word"),
    ([RULE, "The mayor may call a meeting of the board at any time he thinks fit to do so."], "the two readings differ"),
    (["the [?] of [?] shall [?] be"] * 2, "too much can not be read")])
def test_what_is_not_sure_stays_out(texts, why):
    text, _, reason = said_of(texts)
    assert (text, reason) == ("", why)


def test_hindi_words_are_compared_whole():
    assert agreed("भवन की ऊँचाई", "भवन की ऊँचाई") == 1 and agreed("भवन की ऊँचाई", "सड़क की चौड़ाई") < 0.5


def test_a_figure_is_sure_only_when_all_saw_it():
    assert with_marks("not less than 2.5 m up to 300 sq m", "not less than 2.5 m up to 300 sq m", "2.5 xx 300") == "not less than 2.5 m up to 300 sq m"
    assert with_marks("not less than 2.5 m up to 300 sq m", "not less than 2.6 m up to 300 sq m", "2.5 xx 300") == "not less than 2.5 (unclear) m up to 300 sq m"
    assert with_marks("not less than 2.5 m up to 300 sq m", "not less than 2.5 m up to 300 sq m", "25 xx 300") == "not less than 2.5 (unclear) m up to 300 sq m"


def test_answers_that_were_cut_off_are_left_out():
    lines = [json.dumps({"hash": "a", "page": 1, "dpi": 170, "said": "x"}), json.dumps({"hash": "a", "page": 1, "dpi": 120, "err": "cut off"}), '{"hash": "a", "pa']
    assert answers(lines) == {("a", 1): {170: "x"}}


def test_a_page_comes_in_at_its_place_and_is_found(lib, paper):  # noqa: F811
    with lib.login("worker") as con:
        read_and_looked_at(con, paper)
        before = entries(con, paper)
        said = by_model.take(con, paper, Path("none.pdf"), {2: [RULE, RULE], 3: ["never asked"] * 2}, seen=lambda file, page: "2.5 and 300")
        assert "found 1" in said
        how = dict(con.execute("SELECT g.n, g.how FROM page g JOIN reading r ON r.id = g.reading_id WHERE r.hash = %s AND r.live", (paper,)).fetchall())
        assert how == {1: "text", 2: "scan_read", 3: "scan_read", 4: "text"}
        after = entries(con, paper)
        assert set(before) <= set(after) and any("rear setback shall not be less than 2.5 m" in body for _, body in after)


def test_nothing_changes_when_no_page_is_good(lib, paper):  # noqa: F811
    with lib.login("worker") as con:
        reading = save.save_reading(con, paper, PAGES, [])
        by_model.take(con, paper, Path("none.pdf"), {2: [RULE, "EMPTY"]}, seen=lambda file, page: "")
        assert con.execute("SELECT id FROM reading WHERE hash = %s AND live", (paper,)).fetchone()[0] == reading


def test_a_page_with_a_broken_font_gets_new_words_in_the_place_of_the_old(lib, paper):  # noqa: F811
    stairs = "7 Stairs shall be 1.2 m wide in every building"
    with lib.login("worker") as con:
        read_and_looked_at(con, paper)
        assert "pages 1 " in by_model.take(con, paper, Path("none.pdf"), {4: [stairs, stairs]}, seen=lambda file, page: "1.2")  # page 4 is fine: not touched
        assert not any("in every building" in body for _, body in entries(con, paper))
        con.execute("INSERT INTO broken_text (piece_id, kind, way) SELECT p.id, 'false figures', 'test' FROM piece p JOIN reading r ON r.id = p.reading_id "
                    "JOIN piece_place l ON l.piece_id = p.id WHERE r.hash = %s AND r.live AND l.page = 4", (paper,))
        tables = [row for row in entries(con, paper) if "Stairs" not in row[1]]
        assert "found 1" in by_model.take(con, paper, Path("none.pdf"), {4: [stairs, stairs]}, seen=lambda file, page: "7 1.2")
        after = entries(con, paper)
        assert [row for row in after if "Stairs" not in row[1]] == tables
        assert sum("Stairs" in body for _, body in after) == 1 and any("1.2 m wide in every building" in body for _, body in after)
        assert con.execute("SELECT count(*) FROM broken_text b JOIN piece p ON p.id = b.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.live AND r.hash = %s AND b.kind <> 'none'", (paper,)).fetchone()[0] == 0


def test_a_whole_table_stays_on_a_page_with_a_broken_font(lib, paper):  # noqa: F811
    with lib.login("worker") as con:
        read_and_looked_at(con, paper)
        goes = con.execute(by_model.GOES, (paper, [3, 4])).fetchall()
        assert len(goes) == 1  # the clause about stairs; not the table of page 3, which nothing says is broken

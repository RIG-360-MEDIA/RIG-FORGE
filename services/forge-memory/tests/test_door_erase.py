"""Erase one made-up person from a firm's database: their words go, other people's stay."""

from __future__ import annotations

from forge_memory import db
from forge_memory.door.erase_person import erase


def test_one_persons_questions_are_erased_and_nobody_elses(settings, firm_y):
    with db.admin(settings, firm_y) as con:
        for who in ("user:u-gone", "user:u-gone", "user:u-stays"):
            con.execute("INSERT INTO answer_log (who, asked, answered, model) VALUES (%s, 'a made-up question', 'an answer', 'test')", (who,))
        con.execute("INSERT INTO feedback (answer_id, who, good, why) SELECT id, who, false, 'words' FROM answer_log WHERE who LIKE 'user:u-%'")
        copy = "INSERT INTO test_question (kind, lang, question, should, came_from) VALUES ('k', 'en', %s, 'answer', 'a mark') RETURNING id"
        number = con.execute(copy, ("a made-up question",)).fetchone()[0]
        con.execute("UPDATE feedback SET became_test = %s WHERE who = 'user:u-gone'", (number,))
    assert erase(settings, firm_y, "u-gone", really=False) == {"answers": 2, "marks": 2}
    assert erase(settings, firm_y, "u-gone", really=True) == {"answers": 2, "marks": 2}
    assert erase(settings, firm_y, "u-gone", really=False) == {"answers": 0, "marks": 0}
    with db.admin(settings, firm_y) as con:
        assert con.execute("SELECT count(*) FROM answer_log WHERE who = 'user:u-stays' AND asked IS NOT NULL").fetchone()[0] == 1
        assert con.execute("SELECT count(*) FROM answer_log WHERE erased_at IS NOT NULL AND asked IS NULL AND answered IS NULL").fetchone()[0] == 2
        assert con.execute("SELECT count(*) FROM test_question WHERE id = %s", (number,)).fetchone()[0] == 0

"""Erase what a firm's database keeps of one person's questions, on request.

    python -m forge_memory.door.erase_person <firm> <user id in the app> [--really]

Without --really only the number of rows is shown. Run by the operator of the server; no program login can do this.
The app erases its own chats and logs with its admin page; old backups keep their copy until they are dropped.
"""

from __future__ import annotations

import argparse

from .. import db
from ..config import Settings


def erase(settings: Settings, database: str, user: str, *, really: bool) -> dict[str, int]:
    who = f"user:{user}"
    with db.admin(settings, database) as con:  # one transaction: all of it or nothing
        counts = {
            "answers": con.execute("SELECT count(*) FROM answer_log WHERE who = %s AND erased_at IS NULL", (who,)).fetchone()[0],
            "marks": con.execute("SELECT count(*) FROM feedback WHERE who = %s", (who,)).fetchone()[0],
        }
        if really:
            # A mark may have made a test question out of the person's words: that copy goes too.
            con.execute("DELETE FROM test_question WHERE id IN (SELECT became_test FROM feedback WHERE became_test IS NOT NULL AND (who = %s OR answer_id IN (SELECT id FROM answer_log WHERE who = %s)))"
                        " OR question IN (SELECT asked FROM answer_log WHERE who = %s)", (who, who, who))
            con.execute("UPDATE trace SET notes = NULL WHERE answer_id IN (SELECT id FROM answer_log WHERE who = %s)", (who,))
            con.execute("UPDATE feedback SET why = NULL, who = 'erased' WHERE who = %s", (who,))
            con.execute("UPDATE answer_log SET asked = NULL, answered = NULL, who = 'erased', erased_at = now() WHERE who = %s", (who,))
    return counts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="forge_memory.door.erase_person")
    parser.add_argument("firm")
    parser.add_argument("user")
    parser.add_argument("--really", action="store_true", help="erase; without it only count")
    args = parser.parse_args(argv)
    counts = erase(Settings.from_env(), f"forge_firm_{args.firm}", args.user, really=args.really)
    print(f"{'erased' if args.really else 'would erase'}: {counts['answers']} answers, {counts['marks']} marks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

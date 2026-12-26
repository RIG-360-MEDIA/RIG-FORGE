"""Settle what a paper is by what separate readers said of its pages. For papers that settle_papers leaves open because the quoted words are not in its short lists of proving words.

    python -m forge_memory.read.settle_readers forge_law cards.jsonl questions.jsonl answers.jsonl settled-cards.jsonl open.jsonl

Each field needs two readers who did not see each other's answer and say the same, and a quote of one of them that stands letter by letter on the page. For a day the quote must hold that very day;
where code can not read it (old fonts, "Ist July"), all three must say the same. One law may have several names: readers who quote the same printed words mean the same law, then the third one's name counts.
A paper that is no rule at all needs no law and no place. A change without any day stays undated: the library itself then says whether it can be used.
What the words of the page contradict (a "main" paper that alters a rule) needs three. The readers may be strong models; answers "one" and "two" are the first two, "three" is asked where they leave something open.
open.jsonl says for every other paper what is still not settled, and with it nobody may use the paper in an answer."""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import psycopg

from ..config import Settings
from ..db import login
from .alters import alters
from .certain import number_stands
from .days import DAY, day_of
from .law_words import FIGURES
from .letters import whole_words
from .links import EMPTY
from .noted import YEAR, state_name, tidy_name
from .places import COUNTRY
from .settle_papers import OF_A_CHANGE, ROLES, _in_pages, _law, _place_there, _rows, _whole_days
from .settle_ties import _lines
from .sorter import page_texts

ROUNDS = ("one", "two", "three")
ALIKE = 0.75
SAME_WORDS = 0.6
SMALL = EMPTY | {"the", "of", "and", "for", "in", "to", "under", "dated"}
NO_RULE = ("notice", "other")
Said = Mapping[str, str]


def _words(name: str) -> set[str]:
    return set(whole_words(name, 2)) - SMALL


def same_law(one: str, other: str) -> bool:
    """The same name in slightly other words. Another year is another law."""
    a, b = _words(one), _words(other)
    return bool(a and b) and set(YEAR.findall(one.translate(FIGURES))) == set(YEAR.findall(other.translate(FIGURES))) and len(a & b) / len(a | b) >= ALIKE


def _same_words(one: str, other: str) -> bool:
    a, b = set(whole_words(one, 2)) - SMALL, set(whole_words(other, 2)) - SMALL
    return bool(a and b) and len(a & b) / min(len(a), len(b)) >= SAME_WORDS and len(a & b) >= 2


def _by_quote(names: Sequence[tuple[str, Said]], texts: Mapping[int, str]) -> tuple[str, list[Said]]:
    """The last reader's name for the law, when another reader points to the same printed words."""
    if len(names) < len(ROUNDS) or not names[-1][0] or not _in_pages(names[-1][1].get("law_words", ""), texts):
        return "", []
    name, last = names[-1]
    return (name, [last]) if any(other and _same_words(one.get("law_words", ""), last["law_words"]) for other, one in names[:-1]) else ("", [])


def _two(values: Sequence[tuple[str, Said]], alike: Any = lambda a, b: a == b, need: int = 2) -> tuple[str, list[Said]]:
    """The value that enough readers gave, and those readers."""
    for value, _ in values:
        same = [one for other, one in values if value and alike(value, other)]
        if len(same) >= need:
            return value, same
    return "", []


def _day_in(iso: str, quote: str, texts: Mapping[int, str]) -> bool:
    if not _in_pages(quote, texts):
        return False
    return any((day := day_of(hit)) and day.isoformat() == iso for hit in DAY.finditer(_whole_days(quote.replace("(unclear)", " "))))


def decide(row: Mapping[str, Any], asked: Mapping[str, Any], answers: Mapping[str, Mapping[str, Any]], texts: Mapping[int, str], today: str) -> tuple[dict[str, Any] | None, list[str]]:
    rounds = {cond: {key: str(value or "").strip() for key, value in answers[cond].items()} for cond in ROUNDS if cond in answers}
    shown, missing = {n: texts[n] for n in asked["pages"] if n in texts}, []
    if len(rounds) < 2:
        return None, ["no answer"]
    readers = list(rounds.values())

    role, those = _two([(one.get("role", ""), one) for one in readers])
    if role == "main" and alters(texts, row["law"]):
        role, those = _two([(one.get("role", ""), one) for one in readers], need=3)
    role_quote = next((one["role_words"] for one in those if _in_pages(one.get("role_words", ""), shown)), "")
    if role not in ROLES or not role_quote:
        missing.append("role")

    names = [(_law(one.get("law", ""), asked, cond), one) for cond, one in rounds.items()]
    law, those = _two(names, same_law)
    if not law:
        law, those = _by_quote(names, shown)
    if role in NO_RULE and not law:
        law, those = row["law"], []
    known = [name for name in (row["law"], *asked["names"]) if not name.startswith("Paper not sorted")]
    law = next((name for name in known if tidy_name(name) == tidy_name(law)), next((name for name in known if same_law(name, law)), law))
    law_quote = next((one["law_words"] for one in those if _in_pages(one.get("law_words", ""), shown)), "")
    if role in NO_RULE:
        pass
    elif not law or not law_quote or role == "change" and OF_A_CHANGE.search(law):
        missing.append("law")

    days = [(one.get("day", ""), one) for one in readers]
    day, those = _two(days)
    day_quote = next((one["day_words"] for one in those if _day_in(day, one.get("day_words", ""), shown)), "")
    none = sum(not value for value, _ in days) >= 2  # two readers find no day of its own: the paper stays undated, the library knows what to do with that
    upto = _two([(one.get("upto", ""), one) for one in readers])[0] if role == "consolidated" else ""
    if not day_quote and len(those) == len(ROUNDS):
        day_quote = next((one["day_words"] for one in those if _in_pages(one.get("day_words", ""), shown)), "")
    if not none and (not day_quote or day > today):
        missing.append("day")

    place = row["place"]
    if "no" in [one.get("place_right", "").lower() for one in readers] and role not in NO_RULE:
        missing.append("place")
    elif role not in NO_RULE and place and place not in (row["state"], COUNTRY, state_name(row["state"])) and not _place_there(place, law, shown) and "yes" not in [one.get("place_right", "").lower()[:3] for one in readers]:
        missing.append("place")
    if missing:
        return None, missing
    draft = _two([(one.get("draft", "").lower()[:1], one) for one in readers])[0] != "n"
    number = next((one["number"] for one in readers if one.get("number") and number_stands(one["number"], texts)), row.get("number", ""))
    return {**row, "law": law, "role": role, "stage": "draft" if draft else "final", "dated": None if none else day, "text_upto": upto or None, "upto_year_only": False, "number": number, "sure": True, "day_seen": True, "role_seen": True,
            "replaces": row["replaces"] if tidy_name(law) == tidy_name(row["law"]) else [],
            "note": f"{(row.get('note') or '')[:120]} | role: \"{role_quote[:80]}\"; law: \"{law_quote[:90]}\"; day: \"{day_quote[:70]}\"",
            "why": f"{len(readers)} separate AI readers, at least two agree on each point, quotes found on the page by code"}, []


def judge(con: psycopg.Connection, cards: Path, questions: Path, answers: Path, out: Path, left: Path) -> Counter[str]:
    by_id = {row["id"]: row for row in _rows(cards)}
    said: dict[str, dict[str, Any]] = defaultdict(dict)
    for one in _lines(answers):
        if isinstance(one.get("said"), dict):
            said[one["id"]][one["cond"]] = one["said"]
    today = str(con.execute("SELECT current_date").fetchone()[0])
    count: Counter[str] = Counter()
    with out.open("w", encoding="utf8") as good, left.open("w", encoding="utf8") as open_:
        for asked in _lines(questions):
            row = by_id[asked["id"]]
            card, missing = decide(row, asked, said[asked["id"]], page_texts(con, asked["paper"]), today)
            count["settled" if card else f"open: {', '.join(missing)}"] += 1
            print(json.dumps(card or {"id": row["id"], "state": row["state"], "law": row["law"], "missing": missing}, ensure_ascii=False), file=good if card else open_)
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("files", nargs=5, type=Path)
    args = parser.parse_args()
    with login(Settings.from_env(), args.database, "worker") as con:
        print("SETTLED", "; ".join(f"{what} {n}" for what, n in judge(con, *args.files).most_common()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

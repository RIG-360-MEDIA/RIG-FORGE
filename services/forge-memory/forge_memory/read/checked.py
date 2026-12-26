"""Cards that were checked a second time. The sorter says "not sure" often and is right to; such papers are read again, whole, by another reader
(a person or a second AI) who writes a list. This puts the list into the library. The list names who checked, and that is kept with every card."""

from __future__ import annotations

import argparse
import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import date
from pathlib import Path
from typing import Any

from ..config import Settings
from ..db import login
from .cards import Card
from .sorter import page_texts, store

KIND = {"main": "rule", "change": "change", "consolidated": "whole_text_with_changes", "notice": "notice", "other": "other"}
NEEDED = {"id", "pages", "town", "name", "role", "stage", "dated", "starts", "number", "proof", "changes_clauses", "replaces", "left_out"}


def _day(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


def _pages_of(clause: str, texts: Mapping[int, str], pages: Sequence[int]) -> list[int]:
    """Where the changing paper names this clause. When it is not found, every page of it counts: more care, not less."""
    first = re.match(r"(?:Annexure |Chapter |Table )?[\w-]+", clause)
    wanted = re.compile(r"(?<![\w.])" + re.escape(first[0]) + r"(?![\w])") if first else None
    inside = list(range(pages[0], pages[1] + 1))
    return [n for n in inside if wanted is not None and wanted.search(texts.get(n, ""))] or inside


def card_of(row: Mapping[str, Any], texts: Mapping[int, str]) -> Card:
    missing = NEEDED - set(row)
    if missing:
        raise ValueError(f"{row.get('id', '?')}: the list leaves out {', '.join(sorted(missing))}")
    if not row["proof"]:
        raise ValueError(f"{row['id']}: a checked card needs words of the paper that prove it")
    first, last = row["pages"]
    title = row["name"] if row["role"] in ("main", "consolidated") else f"{row['name']}: {row['role']}" + (f" of {row['dated']}" if row["dated"] else "")
    touches = tuple({"clause": c, "page": n, "action": "unknown", "words": c} for c in row["changes_clauses"] for n in _pages_of(c, texts, (first, last)))
    replaces = tuple({"name": r["name"], "page": r.get("page") or first, "words": r["words"]} for r in row["replaces"])
    return Card(first, last, KIND[row["role"]], row["stage"], title, row["name"], row["town"], row["number"], _day(row["dated"]), _day(row["starts"]),
                _day(row.get("text_date")), tuple({"field": "stage", "page": p["page"], "words": p["words"]} for p in row["proof"]), replaces, touches,
                tuple(row["left_out"]), True, ())


def in_order(cards: Sequence[Card]) -> list[Card]:
    """Two papers on one page: the page stays with the first one."""
    out, last = [], 0
    for card in sorted(cards, key=lambda c: c.start):
        moved = replace(card, start=max(card.start, last + 1))
        if moved.start <= moved.end:
            out.append(moved)
            last = moved.end
    return out


def load(settings: Settings, database: str, state: str, rows: Sequence[Mapping[str, Any]], by: str) -> int:
    with login(settings, database, "worker", autocommit=True) as con:
        full = {h[:len(rows[0]["id"])]: h for (h,) in con.execute("SELECT DISTINCT hash FROM reading WHERE live")}
        texts = {row["id"]: page_texts(con, full[row["id"]]) for row in rows if row["id"] in full}
    found: dict[str, list[Card]] = {}
    for row in rows:
        if row["id"] in full:
            found.setdefault(full[row["id"]], []).append(card_of(row, texts[row["id"]]))
        else:
            print(f"not in the library: {row['id']}", flush=True)
    return store(settings, database, state, {h: in_order(cards) for h, cards in found.items()}, ("sort", f"second check: {by}", "1", "list"))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("state")
    parser.add_argument("list", type=Path)
    parser.add_argument("--by", required=True, help="who checked, for example a name or the AI used")
    args = parser.parse_args()
    rows = json.loads(args.list.read_text("utf-8"))
    print(f"{load(Settings.from_env(), args.database, args.state, rows, args.by)} papers checked", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

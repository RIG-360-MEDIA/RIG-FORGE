"""What happened to a paper after it was issued: withdrawn, stopped by a court, the stop lifted, a later start. From a list, one JSON object per line:

    {"id": "ab12cd34ef", "kind": "withdrawn", "on_day": "2026-04-27", "clauses": [], "words": "by notification 12 of 2026", "source": "paper cd34ef56ab, page 1"}

    python -m forge_memory.read.events forge_law events.jsonl --by "who made the list"

The list is the whole truth for each paper it names: events of that paper that are no longer in it are dropped (kept, but without effect)."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any

from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login

KINDS = ("withdrawn", "stopped", "stop_over", "starts")


def checked(row: Mapping[str, Any]) -> dict[str, Any]:
    """A list with a mistake is refused as a whole: a wrong day can bring an old rule back."""
    if len(row.get("id", "")) < 8 or row.get("kind") not in KINDS:
        raise ValueError(f"which paper, and what happened? {row}")
    if len(row.get("words", "")) < 5 or len(row.get("source", "")) < 5:
        raise ValueError(f"{row['id']}: say what happened and which paper says so")
    if row.get("clauses") and row["kind"] in ("withdrawn", "starts"):
        raise ValueError(f"{row['id']}: only a court stops single clauses")
    return {"kind": row["kind"], "on_day": date.fromisoformat(row["on_day"]).isoformat(), "clauses": list(row.get("clauses") or ()), "words": row["words"][:400], "source": row["source"]}


def load(settings: Settings, database: str, rows: Iterable[Mapping[str, Any]], by: str) -> tuple[int, list[str]]:
    """Returns how many events are kept now, and the papers of the list that are not in the library."""
    per_paper: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        per_paper[row["id"]].append(checked(row))
    done, missing = 0, []
    with login(settings, database, "worker", autocommit=True) as con:
        con.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES ('card', %s, '1', %s) ON CONFLICT DO NOTHING", (f"events: {by}", hashlib.sha256(by.encode()).hexdigest()[:12]))
        recipe = con.execute("SELECT id FROM recipe WHERE step = 'card' AND name = %s ORDER BY id DESC LIMIT 1", (f"events: {by}",)).fetchone()[0]
        for paper, events in per_paper.items():
            full: Sequence[tuple[str]] = con.execute("SELECT DISTINCT hash FROM reading WHERE live AND starts_with(hash, %s)", (paper,)).fetchall()
            if len(full) != 1:
                missing.append(paper)
                continue
            done += con.execute("SELECT save_events(%s, %s, %s)", (full[0][0], Jsonb(events), recipe)).fetchone()[0]
    return done, missing


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("list", type=Path)
    parser.add_argument("--by", required=True, help="who made the list, for example the AI used")
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.list.read_text("utf-8").split("\n") if line.strip()]
    done, missing = load(Settings.from_env(), args.database, rows, args.by)
    print(f"EVENTS: {done} kept" + (f"; not in the library: {' '.join(missing)}" if missing else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

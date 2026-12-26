"""What happened to a paper after it was issued: withdrawn, stopped by a court, the stop lifted, a later start. From a list, one JSON object per line:

    {"id": "ab12cd34ef", "kind": "withdrawn", "on_day": "2026-04-27", "clauses": [], "words": "by notification 12 of 2026", "source": "paper cd34ef56ab, page 1"}

    python -m forge_memory.read.events forge_law events.jsonl --by "who made the list"

The start days that papers name themselves are read here too, so both always go in together. This is the whole truth: events that are no longer found are dropped (kept, but without effect)."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .starts import starts_on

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


def _recipe(con: psycopg.Connection, by: str) -> int:
    con.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES ('card', %s, '1', %s) ON CONFLICT DO NOTHING", (f"events: {by}", hashlib.sha256(by.encode()).hexdigest()[:12]))
    return con.execute("SELECT id FROM recipe WHERE step = 'card' AND name = %s ORDER BY id DESC LIMIT 1", (f"events: {by}",)).fetchone()[0]


def found_starts(con: psycopg.Connection) -> list[dict[str, Any]]:
    """Papers that are one rule or one change and name the day they start."""
    texts: dict[tuple[str, date | None], list[str]] = defaultdict(list)
    for paper, dated, body in con.execute(
            "SELECT p.hash, p.dated, q.body FROM paper_part p JOIN reading r ON r.hash = p.hash AND r.live JOIN piece q ON q.reading_id = r.id AND q.kind = 'clause' "
            "WHERE p.newer IS NULL AND p.stage = 'final' AND p.role IN ('main', 'change') AND p.starts IS NULL AND q.body ~* 'into (force|operation|effect)' "
            "AND NOT EXISTS (SELECT 1 FROM paper_part o WHERE o.hash = p.hash AND o.newer IS NULL AND o.id <> p.id) ORDER BY q.id"):
        texts[paper, dated].append(body)
    return [{"id": paper, "kind": "starts", "on_day": found[0].isoformat(), "words": f"starts on this day by its own words: {found[1]}", "source": "the paper itself"}
            for (paper, dated), some in texts.items() if (found := starts_on(some, dated))]


def load(settings: Settings, database: str, rows: Iterable[Mapping[str, Any]], by: str) -> tuple[int, list[str]]:
    """Returns how many events are kept now, and the papers of the list that are not in the library."""
    per_paper: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        per_paper[row["id"]].append(checked(row))
    done, missing = 0, []
    with login(settings, database, "worker", autocommit=True) as con:
        recipe = _recipe(con, by)
        for paper, events in per_paper.items():
            full: Sequence[tuple[str]] = con.execute("SELECT DISTINCT hash FROM reading WHERE live AND starts_with(hash, %s)", (paper,)).fetchall()
            if len(full) != 1:
                missing.append(paper)
                continue
            done += con.execute("SELECT save_events(%s, %s, %s)", (full[0][0], Jsonb(events), recipe)).fetchone()[0]
    return done, missing


def forget(settings: Settings, database: str, papers: Iterable[str], by: str) -> None:
    with login(settings, database, "worker", autocommit=True) as con:
        for paper in papers:
            con.execute("SELECT save_events(%s, '[]', %s)", (paper, _recipe(con, by)))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("list", type=Path, nargs="?", help="without it only the start days are read from the papers")
    parser.add_argument("--by", required=True, help="who made the list, for example the AI used")
    args = parser.parse_args()
    settings = Settings.from_env()
    rows = [json.loads(line) for line in args.list.read_text("utf-8").split("\n") if line.strip()] if args.list else []
    with login(settings, args.database, "worker") as con:
        starts = found_starts(con)
        old = [paper for (paper,) in con.execute("SELECT DISTINCT hash FROM paper_event WHERE NOT dropped")]
    own = {row["id"] for row in rows if row["kind"] == "starts"}  # the list knows better than the program
    starts = [row for row in starts if not row["id"].startswith(tuple(own) or ("-",))]
    full = {row["id"]: next((s["id"] for s in starts if s["id"].startswith(row["id"])), row["id"]) for row in rows}
    rows = [{**row, "id": full[row["id"]]} for row in rows]
    if args.list:
        forget(settings, args.database, [paper for paper in old if not paper.startswith(tuple(row["id"] for row in [*rows, *starts]) or ("-",))], args.by)
    done, missing = load(settings, args.database, [*rows, *starts], args.by)
    print(f"EVENTS: {done} kept, {len(starts)} of them start days" + (f"; not in the library: {' '.join(missing)}" if missing else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

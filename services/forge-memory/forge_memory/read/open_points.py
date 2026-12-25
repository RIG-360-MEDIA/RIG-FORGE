"""What nobody has settled yet about a rulebook, from a list with one JSON object per line:

    {"state": "Sample State", "ids": ["1a2b3c4d"], "kind": "which_counts", "weight": "high", "means": "one sentence for the reader", "settle": "what would settle it"}

    python -m forge_memory.read.open_points forge_law open-points.jsonl --by "who made the list"

The list is the whole truth for every state in it: a point that is gone from it counts as settled. Points of the kind "none" are left out."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .noted import state_name

KINDS, WEIGHTS = ("which_counts", "missing", "court", "reach", "reading", "source"), ("high", "middle", "low")


def checked(row: Mapping[str, Any]) -> dict[str, Any]:
    if row.get("kind") not in KINDS or row.get("weight") not in WEIGHTS or len(row.get("means") or "") < 10:
        raise ValueError(f"what is open, and what does it mean for an answer? {row}")
    if any(len(i) < 8 for i in row.get("ids") or ()):
        raise ValueError(f"an id needs at least 8 letters: {row}")
    return {"kind": row["kind"], "weight": row["weight"], "means": row["means"].strip()[:300], "settle": (row.get("settle") or "")[:200], "ids": list(row.get("ids") or ())}


def load(settings: Settings, database: str, rows: Iterable[Mapping[str, Any]], by: str) -> tuple[int, list[str]]:
    """Returns how many points are open now, and the papers named in them that the library does not have."""
    states: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for row in rows:
        if row.get("kind") != "none":
            point = checked(row)
            states[state_name(row["state"])][point["means"]] = point
    kept, missing = 0, set()
    with login(settings, database, "worker", autocommit=True) as con:
        con.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES ('card', %s, '1', %s) ON CONFLICT DO NOTHING", (f"open points: {by}", hashlib.sha256(by.encode()).hexdigest()[:12]))
        recipe = con.execute("SELECT id FROM recipe WHERE step = 'card' AND name = %s ORDER BY id DESC LIMIT 1", (f"open points: {by}",)).fetchone()[0]
        held = [h for (h,) in con.execute("SELECT DISTINCT hash FROM reading WHERE live")]
        for state, points in states.items():
            place = con.execute("SELECT id FROM thing WHERE kind = 'place' AND name = %s ORDER BY id LIMIT 1", (state,)).fetchone()
            if place is None:
                missing |= {i for point in points.values() for i in point["ids"]}
                continue
            out = []
            for point in points.values():
                papers = [h for h in held if h.startswith(tuple(point["ids"]))] if point["ids"] else []
                missing |= {i for i in point["ids"] if not any(h.startswith(i) for h in papers)}
                out.append({**{key: point[key] for key in ("kind", "weight", "means", "settle")}, "papers": papers})
            kept += con.execute("SELECT save_open_points(%s, %s, %s)", (place[0], Jsonb(out), recipe)).fetchone()[0]
    return kept, sorted(missing)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("list", type=Path)
    parser.add_argument("--by", required=True, help="who made the list, for example the AI used")
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.list.read_text("utf-8").split("\n") if line.strip()]
    kept, missing = load(Settings.from_env(), args.database, rows, args.by)
    print(f"OPEN POINTS: {kept}; papers named in them that are not in the library: {len(missing)} {' '.join(missing[:12])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

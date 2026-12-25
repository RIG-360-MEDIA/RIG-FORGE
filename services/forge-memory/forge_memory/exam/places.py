"""Keep the result of an exam for every place in the library, so that answers for all other places say "not tested yet".

    python -m forge_memory.exam.places DATABASE counts.json --program COMMIT

counts.json comes from exam/count.py. An exam that did not pass as a whole is kept as well: its places may have passed on their own questions."""

from __future__ import annotations

import argparse
import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import psycopg

from ..config import Settings
from ..db import login
from .verdict import place_passed


def save(con: psycopg.Connection, counts: Mapping[str, Any], program: str) -> dict[str, bool]:
    """Place to passed. Questions about several places at once say nothing about one of them and are left out."""
    out = {}
    for place, some in counts.get("places", {}).items():
        if " + " in place:
            continue
        passed = con.execute("SELECT save_place_score(%s, %s, %s, %s, %s, %s, %s, %s)",
                             (place, *(int(some[name]) for name in ("answerable", "right", "traps", "given", "given_right", "dangerous")), program)).fetchone()[0]
        if passed != place_passed(some):
            raise ValueError(f"{place}: the library and the pass program do not agree")
        out[place] = passed
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("counts", type=Path)
    parser.add_argument("--program", required=True, help="the commit that sat the exam")
    args = parser.parse_args()
    with login(Settings.from_env(), args.database, "tester") as con:
        for place, passed in save(con, json.loads(args.counts.read_text("utf-8")), args.program).items():
            print(f"{place}: {'passed' if passed else 'not passed'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

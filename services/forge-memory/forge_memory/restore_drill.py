"""Once a month: is the backup really good? The newest copy is brought back as a second server, every table is read, and it goes away again.

    python -m forge_memory.restore_drill [--copy NAME] [--port 55497]

The running server is not touched: the rows are compared with the counts the nightly backup wrote beside the copy. The result is one small file, `restore-drill.json`, that the alarms read."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import time
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path

from psycopg import sql

from . import backup
from .config import Settings
from .db import admin, all_databases

LEAST_SHARE = 0.99  # rows can be taken away while the copy runs, but not many


def rows_file(place: backup.Place, copy: Path) -> Path:
    """The rows of every table just before the copy was taken. Not inside the copy: Postgres accepts no strange file there."""
    return place.base.parent / "rows" / f"{copy.name}.json"


def counts(settings: Settings, database: str) -> dict[str, int]:
    """Rows of every table that a backup holds. Counting reads every page, so a broken page is found as well.
    Unlogged tables (keys, which must never be in a backup, and the cache of vectors) stay out."""
    with admin(settings, database) as con:
        tables = [r[0] for r in con.execute(
            "SELECT relname FROM pg_class WHERE relkind = 'r' AND relpersistence = 'p' AND relnamespace = 'public'::regnamespace ORDER BY 1")]
        return {t: con.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(t))).fetchone()[0] for t in tables}


def lost(before: dict[str, int], back: dict[str, int]) -> list[str]:
    """What the copy does not bring back, table by table. Pure."""
    if before and not back:
        return ["no table came back"]
    return [f"{table}: {back.get(table, 0)} of {rows} rows" for table, rows in before.items() if back.get(table, 0) < rows * LEAST_SHARE]


def drill(settings: Settings, place: backup.Place, copy: Path, target: Path, port: int) -> dict:
    """Up to one minute after the copy was finished: enough to be whole, without playing days of changes."""
    finished = datetime.fromtimestamp((copy / "forge.json").stat().st_mtime, timezone.utc)
    started, server = time.monotonic(), None
    try:
        server = backup.restore(settings, place, copy, target, port, until=finished + timedelta(minutes=1))
        there = replace(settings, pg_port=port)
        found, wrong = {}, []
        before = json.loads(rows_file(place, copy).read_text(encoding="utf8"))
        for database in all_databases(there):
            back = counts(there, database)
            found[database] = {"tables": len(back), "rows": sum(back.values())}
            wrong += [f"{database}: {w}" for w in lost(before.get(database, {}), back)]
        wrong += [f"{name} did not come back" for name in os.environ.get("FORGE_NIGHTLY_DATABASES", "").split() if name not in found]
        return {"ok": not wrong, "copy": copy.name, "databases": found, "error": "; ".join(wrong) or None, "seconds": round(time.monotonic() - started)}
    finally:
        if server:
            server.stop()
        shutil.rmtree(target, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--copy")
    parser.add_argument("--port", type=int, default=55497)
    args = parser.parse_args()
    settings, place, work = Settings.from_env(), backup.Place.from_env(), Path(os.environ["FORGE_WORK_DIR"])
    at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        copies = sorted(d for d in place.base.iterdir() if rows_file(place, d).is_file())
        if not copies and not args.copy:
            raise backup.BackupError("no copy with written-down row counts yet; the nightly backup makes one")
        copy = place.base / args.copy if args.copy else copies[-1]
        result = drill(settings, place, copy, work / "restore-drill", args.port)
    except Exception as problem:  # noqa: BLE001 - whatever stops the drill is its result
        result = {"ok": False, "error": f"{type(problem).__name__}: {problem}"[:400]}
    out = work / "restore-drill.json"
    fresh = out.with_suffix(".new")
    fresh.write_text(json.dumps({"at": at, **result}, indent=1), encoding="utf8")
    fresh.replace(out)
    print(json.dumps({"at": at, **result}))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

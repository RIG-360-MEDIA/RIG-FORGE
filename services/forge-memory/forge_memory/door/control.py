"""The control room: one page that says what is wrong, in plain words, with the worst first. It only looks; nothing can be changed here.

    python -m forge_memory.door.control plan.json --entry-key file [--door http://…] [--model http://…] [--nightly nightly.json] [--scores scores.json]
    python -m forge_memory.door.control plan.json --check …        prints what is wrong and ends with 1 if somebody must act (for an alarm)

Only for this computer (127.0.0.1), and only for a browser that came with the entry key. What could not be looked at is shown as not known, never as fine."""

from __future__ import annotations

import argparse
import html
import json
import shutil
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import httpx
import psycopg

from ..config import Settings
from ..db import login
from .rooms import Plan
from .try_page import guarded

Level = Literal["act", "look", "not known", "fine"]
ORDER: dict[str, int] = {"act": 0, "not known": 1, "look": 2, "fine": 3}
# What must bring somebody to the computer. Everything else that is counted is work to do, not a fault.
ACT = {"files the index worker gave up on", "sources stopped by the brake", "late jobs (backup, checks)", "half-done upgrades", "switch not confirmed by search"}
NIGHT, LEAST_FREE_GB = timedelta(hours=30), 40


@dataclass(frozen=True)
class Sign:
    room: str
    what: str
    level: Level
    words: str


def counted(room: str, rows: Sequence[tuple[str, int]]) -> list[Sign]:
    return [Sign(room, what, "fine" if not n else "act" if what in ACT else "look", f"{n:,}") for what, n in rows]


def of_database(settings: Settings, database: str, room: str) -> list[Sign]:
    try:
        with login(settings, database, "checker", autocommit=True) as con:
            con.execute("SET statement_timeout = '20s'")
            return counted(room, con.execute("SELECT what, n FROM control_room UNION ALL SELECT what, n FROM control_room_more").fetchall())
    except (psycopg.Error, OSError) as problem:
        return [Sign(room, "database", "act", f"does not answer ({type(problem).__name__})")]


def of_service(what: str, address: str, get: Callable[..., httpx.Response] = httpx.get) -> Sign:
    try:
        code = get(address, timeout=5).status_code
    except httpx.HTTPError as problem:
        return Sign("programs", what, "act", f"does not answer ({type(problem).__name__})")
    return Sign("programs", what, "fine" if code == 200 else "act", "works" if code == 200 else f"answers with {code}")


def of_night(file: Path | None, now: datetime) -> list[Sign]:
    if file is None:
        return []
    try:
        told = json.loads(file.read_text("utf-8"))
        when, parts = datetime.fromisoformat(told["when"]), [(str(one["part"]), bool(one["ok"]), str(one["words"])) for one in told["parts"]]
    except (OSError, ValueError, KeyError, TypeError):
        return [Sign("last night", "backup and compare", "not known", "no report")]
    late = now - when > NIGHT
    return [Sign("last night", "when", "act" if late else "fine", f"{when:%d %b %Y, %H:%M} UTC{' : too long ago' if late else ''}"),
            *(Sign("last night", part, "fine" if ok else "act", words) for part, ok, words in parts)]


def of_scores(file: Path | None) -> list[Sign]:
    """The last exams: one line each, with the pass marks they were held to."""
    if file is None:
        return []
    try:
        rows = json.loads(file.read_text("utf-8"))
        return [_score(one) for one in rows]
    except (OSError, ValueError, KeyError, TypeError):
        return [Sign("exams", "results", "not known", "no results")]


def _score(one: dict[str, Any]) -> Sign:
    asked, right, dangerous = int(one["asked"]), int(one["right"]), int(one["dangerous"])
    passed = right >= one.get("pass_right", 0.9) * asked and dangerous <= one.get("pass_dangerous", 0)
    kind = "practice, seen before" if one.get("practice") else "new questions"
    level: Level = "look" if one.get("practice") else "fine" if passed else "act"
    return Sign("exams", f"{one['name']} ({one['when']}, {kind})", level, f"{right} of {asked} right, {dangerous} dangerously wrong{'' if one.get('practice') else ' : passed' if passed else ' : NOT passed'}")


def of_disk(folder: Path) -> Sign:
    free = shutil.disk_usage(folder).free / 1e9
    return Sign("programs", "room on the disk", "fine" if free >= LEAST_FREE_GB else "act", f"{free:.0f} GB free")


def page_of(signs: Sequence[Sign], now: datetime) -> str:
    said = html.escape
    todo = sorted((s for s in signs if s.level != "fine"), key=lambda s: ORDER[s.level])
    fine = [s for s in signs if s.level == "fine"]
    acts, unknown = sum(s.level == "act" for s in signs), sum(s.level == "not known" for s in signs)
    head = f"{acts} thing{'s' * (acts != 1)} need{'s' * (acts == 1)} somebody" if acts else "Not everything could be looked at" if unknown else "Nothing needs you now"
    name = {"act": "needs somebody", "look": "work to do", "not known": "not known", "fine": "fine"}

    def rows(some: Sequence[Sign]) -> str:
        return "".join(f'<tr class="{s.level.split()[0]}"><td>{name[s.level]}</td><td>{said(s.room)}</td><td>{said(s.what)}</td><td>{said(s.words)}</td></tr>' for s in some)

    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="120">
<title>Forge control room</title><style>
body {{ margin:0; background:#f6f5f0; color:#1d1f1c; font:16px/1.5 "Segoe UI", "Nirmala UI", system-ui, sans-serif }} main {{ max-width:1000px; margin:0 auto; padding:32px 24px 60px }}
h1 {{ font-size:28px; margin:0 0 4px }} p {{ color:#686c64; margin:0 0 22px }} .scroll {{ overflow-x:auto }}
table {{ width:100%; border-collapse:collapse; background:#fff }} td {{ padding:9px 12px; border-bottom:1px solid #dcdcd4; vertical-align:top }} td:first-child {{ white-space:nowrap; font-weight:600 }}
.act td:first-child {{ color:#a52a12 }} .not td:first-child {{ color:#8a5a00 }} .look td:first-child {{ color:#3d5a80 }} .fine td:first-child {{ color:#3f6b3a }}
summary {{ cursor:pointer; margin:26px 0 10px; font-weight:600 }}
</style></head><body><main><h1>{head}</h1><p>Looked at {now:%d %b %Y, %H:%M} UTC. This page looks again every two minutes and changes nothing.</p>
<div class="scroll"><table>{rows(todo)}</table></div><details><summary>{len(fine)} things are fine</summary><div class="scroll"><table>{rows(fine)}</table></div></details></main></body></html>"""


def main() -> int:
    parser = argparse.ArgumentParser(prog="control", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("plan", type=Path, help="the same file the door reads")
    parser.add_argument("--entry-key", type=Path)
    parser.add_argument("--port", type=int, default=55472)
    parser.add_argument("--door")
    parser.add_argument("--model")
    parser.add_argument("--nightly", type=Path)
    parser.add_argument("--scores", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    settings = Settings.from_env()

    def look() -> list[Sign]:
        plan, now = Plan.read(args.plan), datetime.now(timezone.utc)
        services = [of_service(what, f"{at}/health") for what, at in (("the door", args.door), ("the answer model", args.model)) if at]
        rooms = [sign for one in plan.firms.values() for sign in of_database(settings, one.database, "office files")]
        return [*services, of_disk(args.plan.parent), *of_night(args.nightly, now), *of_scores(args.scores), *of_database(settings, plan.law, "rules library"), *rooms]

    if args.check:
        bad = [sign for sign in look() if sign.level in ("act", "not known")]
        for sign in bad:
            print(f"{sign.level.upper()}: {sign.room}: {sign.what}: {sign.words}")
        return 1 if bad else 0
    import uvicorn
    from fastapi.responses import HTMLResponse

    if not args.entry_key:
        parser.error("the page needs an entry key")
    if not (entry := args.entry_key.read_text("utf-8").strip()):
        raise ValueError("the control room needs an entry key")
    app = guarded(entry)

    @app.get("/")
    def page() -> HTMLResponse:
        return HTMLResponse(page_of(look(), datetime.now(timezone.utc)), headers={"Cache-Control": "no-store"})

    uvicorn.run(app, host="127.0.0.1", port=args.port, access_log=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())

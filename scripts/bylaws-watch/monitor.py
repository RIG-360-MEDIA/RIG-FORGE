"""Monitor rules: problems, alert decisions, Telegram."""
from __future__ import annotations

import sqlite3
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from common import BROKEN_AFTER, OVERDUE_HOURS, RENOTIFY_HOURS, Settings, _parse, iso, log, read_env


def problems_of(status: dict, checks: list[dict] | None, at: datetime) -> list[tuple[str, str]]:
    """(key, text) for each problem. Same rules as lib/registry/freshness.ts, plus the watcher itself not running."""
    out: list[tuple[str, str]] = []
    last_run = _parse(status.get("lastRun"))
    if not last_run or at - last_run > timedelta(hours=OVERDUE_HOURS):
        out.append(("watcher", f"the watcher has not run since {last_run.strftime('%d %b %H:%M UTC') if last_run else 'ever'}"))
    rows = checks if checks else [
        {"sourceId": k, "state": v.get("state", ""), "lastOkAt": v.get("okAt"), "consecutiveFailures": v.get("failures") or 0,
         "lastError": v.get("error"), "linkCount": v.get("links"), "maxLinkCount": v.get("maxLinks")}
        for k, v in status.get("sources", {}).items()
    ]
    by_state: dict[str, datetime | None] = {}
    for c in rows:
        ok = _parse(c.get("lastOkAt"))
        cur = by_state.get(c["state"])
        by_state[c["state"]] = ok if (cur is None or (ok and ok > cur)) else cur
    for state, ok in sorted(by_state.items()):
        if not ok or at - ok > timedelta(hours=OVERDUE_HOURS):
            out.append((f"overdue:{state}", f"{state or 'National'}: no good check since {ok.strftime('%d %b %H:%M UTC') if ok else 'ever'}"))
    for c in rows:
        fails = c.get("consecutiveFailures") or 0
        if fails >= BROKEN_AFTER:
            out.append((f"broken:{c['sourceId']}", f"source {c['sourceId']} broken: {fails} failed checks in a row ({(c.get('lastError') or '')[:150]})"))
        elif c.get("linkCount") == 0 and (c.get("maxLinkCount") or 0) > 0:
            out.append((f"broken:{c['sourceId']}", f"source {c['sourceId']}: no document links any more (was {c['maxLinkCount']}); the page changed"))
    # New documents found but not downloadable (robots, server errors): from the shipped status.
    for sid, v in status.get("sources", {}).items():
        if (v.get("downloadFailures") or 0) > 0:
            out.append((f"downloads:{sid}", f"source {sid}: {v['downloadFailures']} new document(s) not downloaded ({(v.get('downloadError') or '')[:150]})"))
    return out



def decide_alerts(db: sqlite3.Connection, found: list[tuple[str, str]], at: datetime) -> list[str]:
    """New problems, repeats every RENOTIFY_HOURS, recoveries. State in the alerts table."""
    msgs = []
    current = {k: t for k, t in found}
    for r in db.execute("SELECT * FROM alerts").fetchall():
        if r["key"] not in current:
            msgs.append(f"recovered: {r['text']}")
            db.execute("DELETE FROM alerts WHERE key=?", (r["key"],))
    for k, t in current.items():
        r = db.execute("SELECT * FROM alerts WHERE key=?", (k,)).fetchone()
        if not r:
            msgs.append(t)
            db.execute("INSERT INTO alerts(key, since, last_sent, text) VALUES(?,?,?,?)", (k, iso(at), iso(at), t))
        elif (_parse(r["last_sent"]) or at) <= at - timedelta(hours=RENOTIFY_HOURS):
            msgs.append(f"still: {t}")
            db.execute("UPDATE alerts SET last_sent=?, text=? WHERE key=?", (iso(at), t, k))
    db.commit()
    return msgs


def send_telegram(settings: Settings, text: str, opener=None) -> bool:
    env = read_env(settings.telegram_env)
    token, chat = env.get("TELEGRAM_BOT_TOKEN"), env.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        log("telegram not configured (FORGE_WATCH_TELEGRAM_ENV)")
        return False
    data = urllib.parse.urlencode({"chat_id": chat, "text": text[:3900], "disable_web_page_preview": "true"}).encode()
    try:
        with (opener or urllib.request.build_opener()).open(urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage", data=data), timeout=30) as r:
            return r.status == 200
    except Exception as e:
        log(f"telegram failed: {type(e).__name__}")  # never log the URL (it holds the token)
        return False


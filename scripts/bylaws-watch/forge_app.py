"""Forge connector client and status reporting."""
from __future__ import annotations

import json
import sqlite3
import subprocess
import urllib.parse
import urllib.request
from check import CheckResult
from common import Settings, USER_AGENT, iso, log, now_utc, read_env
from links import latest_date


class App:
    def __init__(self, settings: Settings, opener=None):
        env = read_env(settings.app_env)
        self.url = env.get("APP_URL", "").rstrip("/")
        self.secret = env.get("CRON_SECRET", "")
        self.opener = opener or urllib.request.build_opener()

    @property
    def configured(self) -> bool:
        return bool(self.url and self.secret)

    def call(self, method: str, path: str, body: dict | None = None, timeout: float = 120) -> dict:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            self.url + path, data=data, method=method,
            headers={"x-cron-secret": self.secret, "Content-Type": "application/json", "User-Agent": USER_AGENT},
        )
        with self.opener.open(req, timeout=timeout) as resp:
            return json.loads(resp.read(8 * 1024 * 1024).decode("utf-8"))


def report_of(r: CheckResult, at: str) -> dict:
    return {
        "sourceId": r.source.id, "state": r.source.state, "authority": r.source.authority, "listingUrl": r.source.url,
        "checkedAt": at, "ok": r.ok, "error": r.error, "linkCount": r.links, "newItems": len(r.items),
    }


def with_listed_date(item: dict) -> dict:
    """Items queued before listedDate existed get it from their link words and URL."""
    if "listedDate" not in item:
        item = {**item, "listedDate": latest_date(f"{item.get('anchorText', '')} {urllib.parse.unquote(item.get('url', ''))}")}
    return item


def flush(db: sqlite3.Connection, app: App) -> tuple[int, int]:
    """Send unsent check reports and queued files (50 per call). Kept for the next run when the app does not answer."""
    if not app.configured:
        log("app not configured (FORGE_WATCH_APP_ENV: APP_URL, CRON_SECRET): reports kept for later")
        return 0, 0
    sent_checks = sent_items = 0
    checks = db.execute("SELECT id, report FROM checks_outbox ORDER BY created").fetchall()
    pending = db.execute("SELECT sha256, item FROM outbox WHERE posted IS NULL ORDER BY created").fetchall()
    first = True
    while first or pending:
        batch, pending = pending[:50], pending[50:]
        body = {"checks": [json.loads(c["report"]) for c in checks] if first else [], "items": [with_listed_date(json.loads(b["item"])) for b in batch]}
        res = app.call("POST", "/api/cron/bylaws-watch", body)
        if not res.get("success"):
            raise RuntimeError(f"app refused the report: {str(res.get('error'))[:200]}")
        at = iso(now_utc())
        if first:
            db.executemany("DELETE FROM checks_outbox WHERE id=?", [(c["id"],) for c in checks])
            sent_checks = len(checks)
        for q in res["data"]["queued"]:
            db.execute("UPDATE outbox SET posted=?, result=? WHERE sha256=?", (at, json.dumps(q), q["sha256"]))
        sent_items += len(batch)
        db.commit()
        first = False
    return sent_checks, sent_items


def write_status(settings: Settings, results: list[CheckResult], at: str) -> None:
    prev = {}
    try:
        prev = json.loads(settings.status.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    sources = prev.get("sources", {})
    for r in results:
        s = sources.get(r.source.id, {})
        s.update({"state": r.source.state, "checkedAt": at, "ok": r.ok, "error": r.error, "new": len(r.items),
                  "downloadFailures": len(r.download_failures), "downloadError": (r.download_failures[0][:200] if r.download_failures else None)})
        if r.ok:
            s.update({"okAt": at, "failures": 0, "links": r.links, "maxLinks": max(s.get("maxLinks") or 0, r.links or 0)})
        else:
            s["failures"] = (s.get("failures") or 0) + 1
        sources[r.source.id] = s
    out = {"lastRun": at, "sources": sources}
    tmp = settings.status.with_suffix(".tmp")
    tmp.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    tmp.replace(settings.status)


def ship_status(settings: Settings) -> bool:
    """Copy status.json to the monitor box (t8:~/forge-ops/from-t3/bylaws-watch.json). Best effort."""
    if not settings.ship_host:
        return False
    script = "mkdir -p ~/forge-ops/from-t3 && cat > ~/forge-ops/from-t3/bylaws-watch.json.tmp && mv ~/forge-ops/from-t3/bylaws-watch.json.tmp ~/forge-ops/from-t3/bylaws-watch.json"
    try:
        r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", "-i", settings.ship_key, settings.ship_host, script],
                           input=settings.status.read_bytes(), capture_output=True, timeout=120)
        if r.returncode != 0:
            log(f"status ship failed: {r.stderr.decode('utf-8', 'replace').strip()[:200]}")
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired) as e:
        log(f"status ship failed: {type(e).__name__}")
        return False


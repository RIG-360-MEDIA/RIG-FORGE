#!/usr/bin/env python3
"""RIG Forge monitor and alerts (gaps F1, F8, F9, G3). Runs on t8 every 15 min.

Reads what the boxes report and what production answers, and sends a
Telegram message when a check starts failing, every few hours while it keeps
failing, and when it recovers. A daily digest says the monitor is alive (no
digest = the monitor or t8 is down).

Checks
  t3 heartbeat     box.json from t3 (box_report.py, every 15 min) not older than 40 min
  disk             t3, t7, t8 and the owner's laptop. boxes.json gives each disk two marks in GB
                   still free: warn (days before trouble) and page (act today). A disk that would
                   be full within a week at the speed of the last days warns too
  t7 / laptop      t7 answers on its page (box_page.py) with its services and the age of the new
                   library's backup; the laptop sends its report once a day
  backup           t3 nightly Qdrant backup ok and < 26 h old
  offbox           off-box copy on t8 ok, checksums verified, and the backup in it < 27 h old
  holds live       the newest backup holds every index that people search (boxes.json, mustBackUp)
  pg backup        database dump on t8 ok and < 26 h old
  media backup     second copy of the chat pictures and files: last good run < 30 h old, and
                   the weekly unlocking of a sample found nothing damaged (media_backup.py)
  drills           Qdrant restore drill of the off-box copy < 35 d, database drill < 8 d
  drift            t3 connector files match the deploy (drift-check.sh), < 26 h old; t8 ops scripts match theirs
  brain / t7       the brain answers on t3 (it runs on t7); t7 reachable on the tailnet
  search           production /api/health/search, hourly (also proves the question log can be written)
  providers        production /api/health/providers, hourly: some provider can answer; every key valid
  recall           production /api/health/recall, daily: known questions find their documents
  alert files      AL-xx.json written by the measurement jobs (nightly run, shelf / rules /
                   registry replays, t3 guards) in ~/forge-ops/alerts and from-t3/alerts

Alert channel: the RIG Telegram bot already used by ROBIN on this box
(~/.config/robin-alerts/telegram.env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID);
messages start with "[RIG Forge]". Production checks need ~/forge-ops/monitor.env
(APP_URL, CRON_SECRET), mode 600.

Usage: forge_monitor.py [--dry-run] [--test-alert] [--force-app]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HOME = Path.home()
OPS = Path(os.environ.get("FORGE_OPS_DIR", HOME / "forge-ops"))
FROM_T3 = OPS / "from-t3"
STATE = OPS / "monitor-state.json"
STATUS = OPS / "monitor-status.json"
ALERTS_ENV = Path(os.environ.get("FORGE_ALERTS_ENV", HOME / ".config" / "robin-alerts" / "telegram.env"))
MONITOR_ENV = OPS / "monitor.env"
T7_ADDR = (os.environ.get("T7_HOST", "100.72.225.89"), int(os.environ.get("T7_PORT", "22")))

BOXES = Path(__file__).with_name("boxes.json")
T7_PAGE = os.environ.get("T7_PAGE", f"http://{T7_ADDR[0]}:55490/box.json")
DISK_MAX_PCT = 93.0
DISK_MIN_FREE_GB = 40.0
FULL_WITHIN_DAYS = 7
TREND_MIN_DAYS = 2
TREND_KEEP_DAYS = 10
DAILY_H = 26
MEDIA_H = 30
OFFBOX_DATA_H = 27  # made 20:45, sent 21:20 UTC: just before the next one it is about 25 h old
REALERT_H = {"crit": 6, "warn": 24}
DIGEST_HOUR_UTC = 23  # 04:30 IST, after the nightly jobs
RECALL_HOUR_UTC = 23
PREFIX = "[RIG Forge]"


@dataclass(frozen=True)
class Result:
    key: str
    ok: bool
    msg: str
    severity: str = "crit"


# ── helpers ────────────────────────────────────────────────────────────────

def now() -> datetime:
    return datetime.now(timezone.utc)


def parse_time(value: object) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def read_env(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        for line in path.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


def age_text(t: datetime | None, at: datetime) -> str:
    if t is None:
        return "never"
    h = (at - t).total_seconds() / 3600
    return f"{h:.1f} h" if h < 48 else f"{h / 24:.1f} d"


# ── checks on files ────────────────────────────────────────────────────────

def check_job(key: str, data: dict | None, max_age_h: float, at: datetime, label: str, time_field: str = "at") -> Result:
    """A nightly/periodic job's status file: ok and fresh."""
    if data is None:
        return Result(key, False, f"{label}: no status file")
    t = parse_time(data.get(time_field)) or parse_time(data.get("at"))
    fresh = t is not None and at - t <= timedelta(hours=max_age_h)
    if not data.get("ok"):
        return Result(key, False, f"{label} FAILED ({age_text(t, at)} ago): {str(data.get('error') or data.get('changed') or '')[:160]}")
    if not fresh:
        return Result(key, False, f"{label} is stale: last success {age_text(t, at)} ago (limit {max_age_h:g} h)")
    return Result(key, True, f"{label} ok, {age_text(t, at)} ago")


def check_heartbeat(box: dict | None, at: datetime, max_min: float = 40) -> Result:
    t = parse_time((box or {}).get("at"))
    if t is None or at - t > timedelta(minutes=max_min):
        return Result("t3_heartbeat", False, f"t3 has not reported for {age_text(t, at)}: t3 down, rebooting, or cut off from t8")
    return Result("t3_heartbeat", True, "t3 reporting")


def disk_result(key: str, label: str, used_pct: float | None, free_gb: float | None, marks: dict | None = None) -> Result:
    if used_pct is None or free_gb is None:
        return Result(key, False, f"{label}: disk unknown", "warn")
    text = f"{label} {used_pct:.0f}% used, {free_gb:.0f} GB free"
    if marks:
        page, warn = free_gb < marks["page"], free_gb < marks["warn"]
        return Result(key, not (page or warn), text, "crit" if page else "warn")
    bad = used_pct >= DISK_MAX_PCT or free_gb < DISK_MIN_FREE_GB
    return Result(key, not bad, text, "crit" if free_gb < 15 else "warn")


def box_marks(box: str) -> dict[str, dict]:
    return ((read_json(BOXES) or {}).get(box) or {}).get("disks") or {}


def disks_of(box: str, report: dict | None) -> list[Result]:
    marks = box_marks(box)
    return [disk_result(f"disk_{box}_{name}", f"{box} {name}", d.get("usedPct"), d.get("freeGb"), marks.get(name))
            for name, d in ((report or {}).get("disks") or {}).items()]


def check_disks(box: dict | None) -> list[Result]:
    here = {}
    for name, d in box_marks("t8").items() or {"root": {"path": str(HOME)}}.items():
        try:
            u = shutil.disk_usage(d["path"])
            here[name] = {"usedPct": u.used * 100 / u.total, "freeGb": u.free / 1e9}
        except OSError:
            here[name] = {}
    return disks_of("t3", box) + disks_of("t8", {"disks": here})


def stamp_time(stamp: object) -> datetime | None:
    """When a backup folder was made: its name is the time, 20261224-204501 (UTC)."""
    try:
        return datetime.strptime(str(stamp), "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def check_offbox(data: dict | None, at: datetime) -> Result:
    """The copy on t8 is as old as the backup in it, not as the moment it was sent (25 Dec 2026:
    a failed backup, the one before sent again, and "ok, 16 h ago" for data two days old)."""
    sent = check_job("offbox", data, DAILY_H, at, "off-box copy to t8")
    made = stamp_time((data or {}).get("stamp"))
    if not sent.ok or made is None:
        return sent if not sent.ok else Result("offbox", False, "off-box copy to t8 does not say which backup it holds")
    if at - made > timedelta(hours=OFFBOX_DATA_H):
        return Result("offbox", False, f"off-box copy to t8 holds an old backup, made {age_text(made, at)} ago (limit {OFFBOX_DATA_H} h)")
    return Result("offbox", True, f"off-box copy to t8 ok, its backup was made {age_text(made, at)} ago")


def check_backed_up(data: dict | None) -> Result:
    """Is every index that people search in the newest backup? Names: boxes.json, t3, mustBackUp."""
    must = ((read_json(BOXES) or {}).get("t3") or {}).get("mustBackUp") or []
    held = {s.get("collection") for s in (data or {}).get("snapshots") or []}
    missing = [name for name in must if name not in held]
    if missing:
        return Result("backup_holds_live", False, f"the newest search backup lacks: {', '.join(missing)}")
    return Result("backup_holds_live", True, "the newest search backup holds every index in use")


def check_media_backup(data: dict | None, has_secret: bool, at: datetime) -> Result:
    """The second copy of the chat pictures and files (media_backup.py)."""
    label = "copy of chat pictures and files"
    if not has_secret:
        return Result("media_backup", False, f"{label}: off, no MEDIA_BACKUP_SECRET in {MONITOR_ENV}", "warn")
    data = data or {}
    last = parse_time(data.get("lastSuccess"))
    error = f": {str(data.get('error'))[:200]}" if data.get("error") else ""
    if last is None or at - last > timedelta(hours=MEDIA_H):
        return Result("media_backup", False, f"{label}: last good run {age_text(last, at)}{' ago' if last else ''} (limit {MEDIA_H} h){error}")
    tested = data.get("check") or {}
    if tested and not tested.get("ok"):
        why = tested.get("error") or f"{tested.get('bad')} of {tested.get('checked')} did not unlock to the right content"
        return Result("media_backup", False, f"{label}: check failed, {str(why)[:200]}")
    if not data.get("ok"):
        return Result("media_backup", False, f"{label}: the newest run failed{error}", "warn")
    return Result("media_backup", True, f"{label} ok, {data.get('files')} files, {age_text(last, at)} ago")


def check_page(box: str, report: dict | None, at: datetime) -> list[Result]:
    """t7 or the laptop: did it report, its disks, its services, the age of its backup."""
    what = (read_json(BOXES) or {}).get(box) or {}
    t = parse_time((report or {}).get("at"))
    limit = what.get("silentAfterMin", 40)
    if t is None or at - t > timedelta(minutes=limit):
        return [Result(f"{box}_report", False, f"{box} has not reported for {age_text(t, at)}", "warn")]
    out = [Result(f"{box}_report", True, f"{box} reporting"), *disks_of(box, report)]
    services = report.get("services") or {}
    down = [k for k, v in services.items() if not v]
    if services:
        out.append(Result(f"{box}_services", not down, f"{box} services down: {', '.join(down)}" if down else f"{box} services up"))
    for name, r in (what.get("results") or {}).items():
        out.append(check_job(f"{box}_{name}", (report.get("results") or {}).get(name), r["maxAgeHours"], at, f"{box} {name.replace('_', ' ')}"))
    return out


def check_copies(at: datetime) -> list[Result]:
    """Copies of other machines that t8 keeps: is the newest one young enough?"""
    out = []
    for name, c in (((read_json(BOXES) or {}).get("t8") or {}).get("copies") or {}).items():
        times = [f.stat().st_mtime for f in Path(c["path"]).expanduser().glob("*.age")]
        age = (at.timestamp() - max(times)) / 3600 if times else None
        words = "none on t8" if age is None else f"newest on t8 is {age / 24:.1f} days old"
        out.append(Result(f"copy_{name}", age is not None and age <= c["maxAgeHours"], f"{name.replace('_', ' ')}: {words}", "warn"))
    return out


def fetch_page(url: str) -> dict | None:
    try:
        with urllib.request.urlopen(url, timeout=20) as r:
            return json.loads(r.read(65536))
    except (OSError, ValueError):
        return None


def with_trend(results: list[Result], state: dict, at: datetime) -> tuple[list[Result], dict]:
    """Warns about a disk that is still above its marks but would be full within a week at the speed
    of the last days. Keeps one free-space number per disk and day (pure)."""
    days = {k: dict(v) for k, v in (state.get("diskDays") or {}).items()}
    out, today = [], at.date()
    for r in results:
        free = re.search(r", (\d+) GB free$", r.msg)
        if not r.key.startswith("disk_") or not free:
            out.append(r)
            continue
        kept = {d: g for d, g in (days.get(r.key) or {}).items() if (today - date.fromisoformat(d)).days <= TREND_KEEP_DAYS}
        kept.setdefault(today.isoformat(), int(free[1]))
        days[r.key] = kept
        first = min(kept)
        span = (today - date.fromisoformat(first)).days
        lost = kept[first] - int(free[1])
        if r.ok and span >= TREND_MIN_DAYS and lost > 0 and int(free[1]) / (lost / span) < FULL_WITHIN_DAYS:
            left = int(free[1]) / (lost / span)
            r = Result(r.key, False, f"{r.msg}, and full in about {left:.0f} days at this speed", "warn")
        out.append(r)
    return out, {**state, "diskDays": days}


def check_services(box: dict | None) -> list[Result]:
    if not box:
        return []
    out = []
    down = [k for k, v in (box.get("services") or {}).items() if not v]
    out.append(Result("t3_services", not down, f"t3 services down: {', '.join(down)}" if down else "t3 services up"))
    b = box.get("brain") or {}
    if b.get("configured"):
        out.append(Result("brain", bool(b.get("ok")), "brain ok" if b.get("ok") else f"brain not answering on t3 (HTTP {b.get('code')}): t7 or the 27B model is down"))
    drift = box.get("opsDrift")
    if drift is None:
        out.append(Result("drift_t3_ops", False, "t3 ops scripts: no OPS_MANIFEST.sha256 (deploy with ops-box-deploy.sh)", "warn"))
    else:
        out.append(Result("drift_t3_ops", not drift, f"t3 ops scripts differ from the deploy: {', '.join(drift)}" if drift else "t3 ops scripts match the deploy", "warn"))
    return out


def check_t7(addr: tuple[str, int] = T7_ADDR) -> Result:
    try:
        with socket.create_connection(addr, timeout=6):
            return Result("t7_reachable", True, "t7 reachable")
    except OSError as e:
        return Result("t7_reachable", False, f"t7 unreachable on the tailnet ({addr[0]}): {e.__class__.__name__}")


def check_local_drift(ops_dir: Path = OPS) -> Result:
    manifest = ops_dir / "OPS_MANIFEST.sha256"
    if not manifest.is_file():
        return Result("drift_t8", False, "t8 ops scripts: no OPS_MANIFEST.sha256 (deploy with ops-box-deploy.sh)", "warn")
    changed = []
    for line in manifest.read_text().splitlines():
        want, _, name = line.partition("  ")
        f = ops_dir / "scripts" / "ops" / name.strip()
        got = hashlib.sha256(f.read_bytes()).hexdigest() if f.is_file() else "missing"
        if got != want.strip():
            changed.append(name.strip())
    return Result("drift_t8", not changed, f"t8 ops scripts differ from the deploy: {', '.join(changed)}" if changed else "t8 ops scripts match the deploy", "warn")


def check_alert_files(alerts_dir: Path, at: datetime) -> list[Result]:
    """Alert files written by the measurement jobs (nightly run, replays, t3 guards;
    plan D-13). One file per alert id: {id, ok, severity, msg, at, maxAgeH}. A file
    older than its maxAgeH means the job stopped reporting: that is an alert too."""
    out: list[Result] = []
    if not alerts_dir.is_dir():
        return out
    for f in sorted(alerts_dir.glob("AL-*.json")):
        data = read_json(f)
        key = f"alert_{f.stem}"
        if not isinstance(data, dict) or not str(data.get("id", "")).startswith("AL-"):
            out.append(Result(key, False, f"{f.stem}: alert file unreadable", "warn"))
            continue
        sev = "crit" if data.get("severity") == "crit" else "warn"
        t = parse_time(data.get("at"))
        try:
            max_h = float(data.get("maxAgeH") or DAILY_H)
        except (TypeError, ValueError):
            max_h = float(DAILY_H)
        if t is None or at - t > timedelta(hours=max_h):
            out.append(Result(key, False, f"{data['id']}: the job behind this alert has not reported for {age_text(t, at)} (limit {max_h:g} h)", "warn"))
            continue
        out.append(Result(key, bool(data.get("ok")), f"{data['id']} {str(data.get('msg') or '')[:300]}", sev))
    return out


# ── checks on production ───────────────────────────────────────────────────

def app_get(app_url: str, secret: str, path: str, timeout: float = 150) -> tuple[int, dict]:
    req = urllib.request.Request(f"{app_url.rstrip('/')}{path}", headers={"x-cron-secret": secret, "user-agent": "forge-monitor"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}
    except Exception as e:  # noqa: BLE001 - network failure is a result
        return 0, {"error": e.__class__.__name__}


def search_results(code: int, body: dict) -> list[Result]:
    if code == 0:
        return [Result("search", False, f"production unreachable ({body.get('error')})")]
    out = [Result("search", code == 200, "search ok" if code == 200 else f"search health HTTP {code}: {', '.join(body.get('failures') or [])[:200]}")]
    ql = body.get("queryLog")
    if isinstance(ql, dict):
        st = ql.get("selfTest") or {}
        recent = parse_time((ql.get("lastError") or {}).get("at"))
        recent_fail = ql.get("failures", 0) > 0 and recent is not None and now() - recent < timedelta(hours=2)
        ok = bool(st.get("ok")) and not recent_fail
        msg = "question log writable" if ok else f"question log writes failing: self-test {st.get('error') or 'ok'}; {ql.get('failures')} failed writes, last: {(ql.get('lastError') or {}).get('message', '')[:120]}"
        out.append(Result("query_log", ok, msg))
    return out


def provider_results(code: int, body: dict) -> list[Result]:
    if code in (0, 404):
        return []  # unreachable is reported by "search"; 404 = not deployed yet
    usable = body.get("usable") or []
    out = [Result("providers", code == 200, f"answer providers usable: {', '.join(usable)}" if code == 200 else "NO answer provider can answer (brain and every cloud key failed)")]
    warnings = body.get("warnings") or []
    out.append(Result("provider_keys", not warnings, "; ".join(warnings)[:300] if warnings else "every configured key valid", "warn"))
    return out


def recall_result(code: int, body: dict) -> list[Result]:
    if code in (0, 404):
        return []
    hits, of = body.get("hits"), body.get("of")
    msg = f"search recall {hits}/{of}" + (f", missed: {', '.join(body.get('missed') or [])}" if body.get("missed") else "")
    return [Result("recall", code == 200, msg)]


# ── state and alerts ───────────────────────────────────────────────────────

RETIRED = {"drill_local", "drill_offbox"}  # replaced by drill_search on 25 Dec 2026


def decide(results: list[Result], state: dict, at: datetime) -> tuple[list[str], dict]:
    """Alert messages for this run and the new state (pure)."""
    checks = dict(state.get("checks") or {})
    messages: list[str] = []
    for r in results:
        prev = checks.get(r.key)
        entry = {"ok": r.ok, "msg": r.msg, "severity": r.severity, "since": at.isoformat(), "lastAlert": None}
        if prev and prev.get("ok") == r.ok:
            entry["since"] = prev.get("since", entry["since"])
            entry["lastAlert"] = prev.get("lastAlert")
        if not r.ok:
            last = parse_time(entry["lastAlert"])
            worse = bool(prev) and prev.get("severity") != "crit" and r.severity == "crit"
            if prev is None or prev.get("ok") or worse or last is None or at - last >= timedelta(hours=REALERT_H.get(r.severity, 6)):
                repeat = bool(prev and not prev.get("ok"))
                messages.append(f"{'🔴' if r.severity == 'crit' else '🟠'} {r.msg}" + (f" (failing since {age_text(parse_time(entry['since']), at)} ago)" if repeat else ""))
                entry["lastAlert"] = at.isoformat()
        elif prev is not None and not prev.get("ok"):
            messages.append(f"✅ recovered: {r.msg}")
        checks[r.key] = entry
    now_checked = {r.key for r in results}
    gone = {k for k in checks if k in RETIRED and k not in now_checked}
    return messages, {**state, "checks": {k: v for k, v in checks.items() if k not in gone}}


def digest(state: dict, at: datetime) -> str | None:
    if at.hour != DIGEST_HOUR_UTC or state.get("lastDigest", "")[:10] == at.date().isoformat():
        return None
    checks = state.get("checks") or {}
    failing = [c["msg"] for c in checks.values() if not c.get("ok")]
    head = f"daily check: {len(checks) - len(failing)}/{len(checks)} ok"
    return head + ("\nfailing:\n- " + "\n- ".join(failing) if failing else "")


def send_telegram(text: str, env: dict[str, str]) -> bool:
    token, chat = env.get("TELEGRAM_BOT_TOKEN"), env.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        return False
    data = urllib.parse.urlencode({"chat_id": chat, "text": f"{PREFIX} {text}"[:4000], "disable_web_page_preview": "true"}).encode()
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/sendMessage", data=data, timeout=20) as r:
            return json.loads(r.read()).get("ok") is True
    except Exception:  # noqa: BLE001 - kept in the outbox and retried
        return False


FALLBACK_AFTER_H = 2
FALLBACK_EVERY_H = 24


def fallback_due(state: dict, at: datetime) -> bool:
    """T7-X3: Telegram has not delivered for FALLBACK_AFTER_H hours -> one GitHub issue
    (at most one per FALLBACK_EVERY_H)."""
    since = parse_time(state.get("outboxSince"))
    last = parse_time(state.get("lastIssue"))
    if not state.get("outbox") or since is None or at - since < timedelta(hours=FALLBACK_AFTER_H):
        return False
    return last is None or at - last >= timedelta(hours=FALLBACK_EVERY_H)


def open_issue(text: str, env: dict[str, str]) -> bool:
    """Fallback channel: a GitHub issue in FORGE_ALERT_GH_REPO with FORGE_ALERT_GH_TOKEN
    (a token that may only create issues). Off when either is missing."""
    token, repo = env.get("FORGE_ALERT_GH_TOKEN"), env.get("FORGE_ALERT_GH_REPO")
    if not token or not repo:
        return False
    body = json.dumps({"title": f"{PREFIX} alerts not delivered by Telegram", "body": text[:60000], "labels": ["ops-alert"]}).encode()
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}/issues", data=body, method="POST",
                                 headers={"authorization": f"Bearer {token}", "accept": "application/vnd.github+json", "user-agent": "forge-monitor"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status == 201
    except Exception:  # noqa: BLE001 - next run retries
        return False


# ── main ───────────────────────────────────────────────────────────────────

def gather(at: datetime, state: dict, force_app: bool) -> list[Result]:
    box = read_json(FROM_T3 / "box.json")
    results = [check_heartbeat(box, at), *check_disks(box), *check_services(box), check_t7(), check_local_drift(),
               *check_page("t7", fetch_page(T7_PAGE), at), *check_page("laptop", read_json(OPS / "from-laptop" / "box.json"), at), *check_copies(at)]
    results.append(check_job("backup", read_json(FROM_T3 / "status.json"), DAILY_H, at, "t3 Qdrant backup", "lastSuccess"))
    results.append(check_offbox(read_json(FROM_T3 / "offbox-status.json"), at))
    results.append(check_backed_up(read_json(FROM_T3 / "status.json")))
    results.append(check_job("pg_backup", read_json(OPS / "pg-status.json"), DAILY_H, at, "database dump", "lastSuccess"))
    results.append(check_job("drill_search", read_json(OPS / "restore-drill.json"), 35 * 24, at, "old search: restore drill on t8"))
    results.append(check_job("drill_pg", read_json(OPS / "pg-drill.json"), 8 * 24, at, "database restore drill"))
    results.append(check_job("drift_t3", read_json(FROM_T3 / "drift.json"), DAILY_H, at, "t3 connector drift check"))
    results += check_alert_files(OPS / "alerts", at)
    results += check_alert_files(FROM_T3 / "alerts", at)

    env = read_env(MONITOR_ENV)
    app, secret = env.get("APP_URL", "https://rig-forge.onrender.com"), env.get("CRON_SECRET", "")
    checks = state.get("checks") or {}
    results.append(check_media_backup(read_json(OPS / "media-backup-status.json"), bool(env.get("MEDIA_BACKUP_SECRET")), at))
    failing = lambda *keys: any(k in checks and not checks[k].get("ok") for k in keys)  # noqa: E731
    if not secret:
        results.append(Result("monitor_config", False, f"no CRON_SECRET in {MONITOR_ENV}: production checks off", "warn"))
        return results
    if force_app or at.minute < 15 or failing("search", "query_log"):
        results += search_results(*app_get(app, secret, "/api/health/search"))
    if force_app or at.minute < 15 or failing("providers", "provider_keys"):
        results += provider_results(*app_get(app, secret, "/api/health/providers"))
    if force_app or (at.hour == RECALL_HOUR_UTC and at.minute < 15) or failing("recall"):
        results += recall_result(*app_get(app, secret, "/api/health/recall", timeout=300))
    return results


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="print, do not send or save state")
    ap.add_argument("--test-alert", action="store_true", help="send one test message and exit")
    ap.add_argument("--force-app", action="store_true", help="run the production checks now")
    args = ap.parse_args()
    alerts_env = read_env(ALERTS_ENV)
    at = now()
    if args.test_alert:
        ok = send_telegram(f"test alert from the Forge monitor on {socket.gethostname()} at {at.isoformat(timespec='seconds')}", alerts_env)
        print("sent" if ok else "NOT sent")
        return 0 if ok else 1

    state = read_json(STATE) or {}
    results, state = with_trend(gather(at, state, args.force_app), state, at)
    messages, state = decide(results, state, at)
    d = digest(state, at)
    if d:
        messages.append(d)
        state["lastDigest"] = at.isoformat()
    outbox = (state.get("outbox") or []) + messages
    if args.dry_run:
        print("\n".join(outbox) or "(no alerts)")
        print(json.dumps([r.__dict__ for r in results], indent=1))
        return 0
    if outbox:
        text = "\n".join(outbox)
        if send_telegram(text, alerts_env):
            state["outbox"], state["outboxSince"] = [], None
        else:
            state["outbox"] = outbox[-20:]
            state["outboxSince"] = state.get("outboxSince") or at.isoformat()
            if fallback_due(state, at) and open_issue(text, read_env(MONITOR_ENV)):
                state["lastIssue"] = at.isoformat()
    OPS.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(state, indent=1))
    STATUS.write_text(json.dumps({"at": at.isoformat(), "ok": all(r.ok for r in results), "results": [r.__dict__ for r in results]}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""RIG Forge alert rules (plan ST7.02.02; docs/runbooks/ALERTS.md). Runs on t8 every 5 min.

Evaluates the rules whose signals exist today and writes one alert file per
alert (~/forge-ops/alerts/AL-xx.json); forge_monitor.py delivers them through
the RIG Telegram channel (dedupe, re-alert, recovered). Thresholds come from the
JSON block in docs/runbooks/ALERTS.md, never from code constants (SUB a).

  AL-01 / AL-02 / AL-19 / AL-20   probe streams: N consecutive failed slots, or 24 h availability
                                  over scheduled slots below the stream's floor
  AL-14                           monitoring down: no probe result for 30 min
  AL-16                           backup age: Qdrant snapshot / pg_dump > 26 h, off-site > 50 h
  AL-10-t8                        t8 disks: > 85% warn, > 92% page (t3's own: t3-guards.sh)

Usage: forge_alert_rules.py [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import forge_probes as probes  # noqa: E402

OPS = Path(os.environ.get("FORGE_OPS_DIR", Path.home() / "forge-ops"))
ALERTS_MD = Path(os.environ.get("FORGE_ALERTS_MD", Path(__file__).resolve().parents[2] / "docs" / "runbooks" / "ALERTS.md"))


def load_thresholds(md: Path = ALERTS_MD) -> dict:
    m = re.search(r"## Thresholds \(read by code\)\s*```json\s*(\{.*?\})\s*```", md.read_text(encoding="utf-8"), re.S)
    if not m:
        raise ValueError(f"no thresholds JSON block in {md}")
    return json.loads(m.group(1))


def parse_time(v: object) -> datetime | None:
    if not isinstance(v, str) or not v:
        return None
    try:
        t = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def stream_alert(rows: list[dict], stream: str, cfg: dict, now: datetime, min_recorded: float) -> tuple[bool, str]:
    mine = sorted((r for r in rows if r.get("stream") == stream), key=lambda r: r["slot"])
    last = mine[-cfg["consecutive"]:]
    if len(last) == cfg["consecutive"] and all(r.get("ok") != "1" for r in last):
        return False, f"{stream}: {cfg['consecutive']} consecutive failed probes ({', '.join(r.get('cls', '?') for r in last)})"
    floor = cfg.get("minAvailability24h")
    if floor:
        a = probes.availability(rows, stream, now - timedelta(hours=24), probes.slot_start(stream, now), min_recorded=0.0)
        if a["scheduled"] and a["availability"] < floor:
            return False, f"{stream}: availability {a['ok']}/{a['scheduled']} = {a['availability'] * 100:.1f}% over 24 h (floor {floor * 100:.0f}%, unrecorded slots count as failures)"
    return True, f"{stream}: ok"


def monitoring_down(rows: list[dict], now: datetime, minutes: float) -> tuple[bool, str]:
    times = [t for t in (parse_time(r.get("recordedAt")) for r in rows) if t]
    if not times:
        return False, "no probe result recorded yet"
    age = (now - max(times)).total_seconds() / 60
    return (age <= minutes, f"last probe result {age:.0f} min ago" + ("" if age <= minutes else f" (limit {minutes:g} min): probes or t8 down"))


def backup_age(name: str, status: dict | None, field: str, max_h: float, now: datetime) -> tuple[bool, str]:
    t = parse_time((status or {}).get(field)) or parse_time((status or {}).get("at") if (status or {}).get("ok") else None)
    if t is None:
        return False, f"{name}: no successful run on record"
    h = (now - t).total_seconds() / 3600
    return (h <= max_h, f"{name}: last good {h:.1f} h ago (limit {max_h:g} h)")


def disk_alert(pcts: dict[str, float], warn: float, page: float) -> tuple[bool, str, str]:
    if not pcts:
        return False, "warn", "disk usage unknown"
    worst = max(pcts.values())
    text = ", ".join(f"{k} {v:.0f}%" for k, v in sorted(pcts.items()))
    if worst > page:
        return False, "crit", f"{text} (page above {page:g}%; RB-08)"
    if worst > warn:
        return False, "warn", f"{text} (warn above {warn:g}%; RB-08)"
    return True, "warn", text


def write_alert(alert_id: str, ok: bool, severity: str, msg: str, max_age_h: float, dry: bool) -> None:
    body = {"id": alert_id, "ok": ok, "severity": severity, "msg": msg[:600], "at": datetime.now(timezone.utc).isoformat(), "maxAgeH": max_age_h}
    if dry:
        print(json.dumps(body))
        return
    d = OPS / "alerts"
    d.mkdir(parents=True, exist_ok=True)
    tmp = d / f"{alert_id}.json.tmp"
    tmp.write_text(json.dumps(body) + "\n")
    os.replace(tmp, d / f"{alert_id}.json")


def read_json(p: Path) -> dict | None:
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    th = load_thresholds()
    now = datetime.now(timezone.utc)
    rows = probes.read_rows()
    pc = th["probes"]
    if rows:  # probes not started yet: no probe alerts (AL-14 would page forever)
        for stream, cfg in pc["streams"].items():
            ok, msg = stream_alert(rows, stream, cfg, now, pc["minRecordedShare"])
            write_alert(cfg["alert"], ok, "crit", msg, 1, a.dry_run)
        ok, msg = monitoring_down(rows, now, pc["monitoringDownMin"])
        write_alert("AL-14", ok, "crit", msg, 1, a.dry_run)

    ba = th["backupAge"]
    checks = [
        ("Qdrant snapshot (t3)", read_json(OPS / "from-t3" / "status.json"), "lastSuccess", ba["snapshotH"]),
        ("database dump", read_json(OPS / "pg-status.json"), "lastSuccess", ba["pgDumpH"]),
        ("off-site copy (R2)", read_json(OPS / "offsite-status.json"), "lastSuccess", ba["offsiteH"]),
    ]
    results = [backup_age(n, s, f, h, now) for n, s, f, h in checks]
    bad = [m for ok, m in results if not ok]
    write_alert("AL-16", not bad, "warn", "; ".join(bad) if bad else "backups fresh", 1, a.dry_run)

    pcts: dict[str, float] = {}
    for p in [str(Path.home()), "/mnt/c"]:
        if Path(p).is_dir():
            u = shutil.disk_usage(p)
            pcts[f"t8 {p}"] = u.used * 100 / u.total
    ok, sev, msg = disk_alert(pcts, th["disk"]["warnPct"], th["disk"]["pagePct"])
    write_alert("AL-10-t8", ok, sev, msg, 1, a.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())

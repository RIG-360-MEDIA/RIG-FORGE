#!/usr/bin/env python3
"""Box report for the Forge monitor (gap F9). Runs on t3 every 15 minutes.

Writes ~/forge-ops/box.json: disk use, whether each local service answers
(connector, Qdrant, rag-core) and the brain's health (which also proves t7,
where the brain runs, is reachable). Then copies box.json and the nightly job
results (backup, restore drill, drift, off-box copy) to t8, where
forge_monitor.py reads them. A box.json on t8 that stops changing means t3 is
down or cut off.

Stdlib only. Env: BACKUP_DIR, OFFBOX_HOST, OFFBOX_KEY (see offbox-sync.sh).
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HOME = Path.home()
OPS = HOME / "forge-ops"
BACKUP_DIR = Path(os.environ.get("BACKUP_DIR", "/mnt/c/forge-backups/qdrant"))
HOST = os.environ.get("OFFBOX_HOST", "trijya-8@100.95.0.11")
KEY = os.environ.get("OFFBOX_KEY", str(HOME / ".ssh" / "to_trijya8"))
DISKS = {"wsl_root": "/", "windows_c": "/mnt/c"}
SERVICES = {
    "connector": "http://127.0.0.1:8787/health",
    "qdrant": "http://127.0.0.1:6333/readyz",
    "rag_core": "http://127.0.0.1:8790/v1/health",
}
BRAIN = "http://127.0.0.1:8787/brain/health"
SHIP = {  # name on t8 -> local file
    "status.json": BACKUP_DIR / "status.json",
    "drill.json": BACKUP_DIR / "drill.json",
    "drift.json": OPS / "drift.json",
    "offbox-drill.json": OPS / "offbox-drill.json",
}


def disk(path: str) -> dict:
    try:
        u = shutil.disk_usage(path)
        return {"path": path, "usedPct": round(u.used * 100 / u.total, 1), "freeGb": round(u.free / 1e9, 1)}
    except OSError as e:
        return {"path": path, "error": str(e)[:120]}


def http(url: str, timeout: float = 8) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status, r.read(4096)
    except urllib.error.HTTPError as e:
        return e.code, b""
    except Exception:  # noqa: BLE001 - any failure means "not answering"
        return 0, b""


def brain() -> dict:
    code, body = http(BRAIN, timeout=15)
    if code == 404:
        return {"configured": False}
    try:
        j = json.loads(body or b"{}")
    except ValueError:
        j = {}
    ok = code == 200 and j.get("ok") is True and j.get("loaded") is not False
    return {"configured": True, "ok": ok, "code": code, "model": j.get("model"), "failed": j.get("failed"), "busy": j.get("busy")}


def ops_drift() -> list[str] | None:
    """Files under ~/forge-ops/scripts/ops that differ from the last ops deploy (gap F8)."""
    manifest = OPS / "OPS_MANIFEST.sha256"
    if not manifest.is_file():
        return None
    changed = []
    for line in manifest.read_text().splitlines():
        want, _, name = line.partition("  ")
        f = OPS / "scripts" / "ops" / name.strip()
        got = hashlib.sha256(f.read_bytes()).hexdigest() if f.is_file() else "missing"
        if got != want.strip():
            changed.append(name.strip())
    return changed


def report() -> dict:
    services = {name: http(url)[0] == 200 for name, url in SERVICES.items()}
    return {
        "box": "t3",
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "disks": {k: disk(p) for k, p in DISKS.items()},
        "services": services,
        "brain": brain(),
        "opsDrift": ops_drift(),
    }


def ship(files: dict[str, Path]) -> bool:
    """Copy the files that exist to t8:~/forge-ops/from-t3/ in one ssh call."""
    present = {n: p for n, p in files.items() if p.is_file()}
    script = "mkdir -p ~/forge-ops/from-t3/alerts && cd ~/forge-ops/from-t3 && python3 -c 'import json,sys\nfor n,t in json.load(sys.stdin).items(): open(n+\".tmp\",\"w\").write(t)' && for f in *.tmp alerts/*.tmp; do if [ -e \"$f\" ]; then mv \"$f\" \"${f%.tmp}\"; fi; done"
    payload = json.dumps({n: p.read_text(errors="replace") for n, p in present.items()})
    r = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", "-i", KEY, HOST, script],
        input=payload, text=True, capture_output=True, timeout=120,
    )
    if r.returncode != 0:
        print(f"ship failed: {r.stderr.strip()[:200]}", file=sys.stderr)
    return r.returncode == 0


def main() -> int:
    OPS.mkdir(exist_ok=True)
    rep = report()
    (OPS / "box.json").write_text(json.dumps(rep) + "\n")
    # Alert files of the t3 jobs (nightly run, replays, t3-guards; plan D-13) go to
    # t8's from-t3/alerts/, where forge_monitor.py delivers them.
    alerts = {f"alerts/{p.name}": p for p in sorted((OPS / "alerts").glob("AL-*.json"))}
    ok = ship({"box.json": OPS / "box.json", **SHIP, **alerts})
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

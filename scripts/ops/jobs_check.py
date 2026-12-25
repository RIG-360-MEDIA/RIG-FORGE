#!/usr/bin/env python3
"""Compares infra/jobs.yaml with what really runs: names jobs that run but are not listed, and listed jobs that are gone.

  python scripts/ops/jobs_check.py            asks t3, t7, t8 (by ssh), this laptop and the workflow files; changes nothing
Needs PyYAML. Exit 1 when the list and the machines differ.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
HOSTS = {"t3": "trijya-3", "t7": "trijya-7-embed", "t8": "trijya-8"}
OURS = re.compile(r"forge|nas-connector|bylaws|qdrant|cloudflared/ensure", re.I)
# A one-off run of a listed job, started by hand.
ONE_OFF = re.compile(r"-now\.(service|timer)$")
ASK = r"""crontab -l 2>/dev/null | grep -vE '^\s*(#|$)'
XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user list-units --type=service,timer --all --no-legend --plain | awk '{print "unit " $1}'"""


def on_box(box: str) -> list[str]:
    done = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", HOSTS[box], ASK], capture_output=True, text=True, timeout=90)
    if not done.stdout:
        raise RuntimeError(f"{box} does not answer")
    return [line for line in done.stdout.splitlines() if OURS.search(line) and not ONE_OFF.search(line)]


def on_laptop() -> list[str]:
    ask = "Get-ScheduledTask | Where-Object { $_.TaskName -match 'forge' } | ForEach-Object { $_.TaskName }"
    return subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True, timeout=90).stdout.split("\n")


def on_github() -> list[str]:
    return [f"github:{f.name}" for f in (ROOT / ".github/workflows").glob("*.yml") if re.search(r"^\s*- cron:", f.read_text(encoding="utf8"), re.M)]


def compare(jobs: list[dict], lines: list[str]) -> tuple[list[str], list[str]]:
    """(lines no job explains, ids of jobs no line shows). Pure."""
    def shows(job: dict, line: str) -> bool:
        return any(part in line for part in job["found_by"].split("|"))

    def twin(line: str) -> str:  # a timer explains the service of the same name
        return re.sub(r"\.service$", ".timer", line)

    unknown = [line for line in lines if not any(shows(j, line) or shows(j, twin(line)) for j in jobs)]
    gone = [j["id"] for j in jobs if j["state"] in ("active", "paused") and j["kind"] != "manual" and not any(shows(j, line) for line in lines)]
    return unknown, gone


def main() -> int:
    jobs = yaml.safe_load((ROOT / "infra/jobs.yaml").read_text(encoding="utf8"))["jobs"]
    places = {**{box: (lambda b=box: on_box(b)) for box in HOSTS}, "laptop": on_laptop, "github": on_github}
    bad = 0
    for place, ask in places.items():
        here = [j for j in jobs if j["placement"] == place]
        unknown, gone = compare(here, [line.strip() for line in ask() if line.strip()])
        bad += len(unknown) + len(gone)
        print(f"{place}: {len(here)} listed", *(f"\n  NOT LISTED: {line[:150]}" for line in unknown), *(f"\n  LISTED BUT NOT THERE: {i}" for i in gone))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

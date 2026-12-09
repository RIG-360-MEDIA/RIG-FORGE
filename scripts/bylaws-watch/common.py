"""Shared constants, time/log helpers, Settings and env reading."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path


HERE = Path(__file__).resolve().parent
USER_AGENT = "RIG-Forge-bylaws-watch/1.0 (+official-source change check; contact: forge-ops@rig360media.com)"
MAX_LISTING_BYTES = 4 * 1024 * 1024
MAX_PDF_BYTES = 60 * 1024 * 1024
OVERDUE_HOURS = 36  # same as lib/registry/freshness.ts
ROBOTS_UNREACHABLE_DAYS = 30  # RFC 9309 2.3.1.4: robots.txt unreachable this long may be treated as unavailable
BROKEN_AFTER = 2  # same as lib/registry/freshness.ts
RENOTIFY_HOURS = 12



def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def log(msg: str) -> None:
    print(f"{iso(now_utc())} {msg}", flush=True)


@dataclass(frozen=True)
class Settings:
    home: Path = field(default_factory=lambda: Path(os.path.expanduser(os.environ.get("FORGE_WATCH_HOME", "~/forge-watch"))))
    sources: Path = field(default_factory=lambda: Path(os.environ.get("FORGE_WATCH_SOURCES", str(HERE / "sources.json"))))
    app_env: Path = field(default_factory=lambda: Path(os.path.expanduser(os.environ.get("FORGE_WATCH_APP_ENV", "~/forge-ops/monitor.env"))))
    telegram_env: Path = field(default_factory=lambda: Path(os.path.expanduser(os.environ.get("FORGE_WATCH_TELEGRAM_ENV", "~/.config/robin-alerts/telegram.env"))))
    connector: str = field(default_factory=lambda: os.environ.get("FORGE_WATCH_CONNECTOR", "http://127.0.0.1:8787").rstrip("/"))
    ingest_python: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_INGEST_PY", "~/forge-ingest/py311/bin/python")))
    ingest_dir: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_INGEST_DIR", "~/forge-ingest/current")))
    extract_pages: int = field(default_factory=lambda: int(os.environ.get("FORGE_WATCH_EXTRACT_PAGES", "4")))
    recheck_per_source: int = field(default_factory=lambda: int(os.environ.get("FORGE_WATCH_RECHECK", "15")))
    allow_private: bool = field(default_factory=lambda: os.environ.get("FORGE_WATCH_ALLOW_PRIVATE") == "1")  # tests only
    # t3 ships status.json to t8 after each check (same path and key as scripts/ops/box_report.py);
    # the monitor on t8 reads it from there (FORGE_WATCH_STATUS_IN).
    ship_host: str = field(default_factory=lambda: os.environ.get("FORGE_WATCH_SHIP_HOST", ""))
    ship_key: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_SHIP_KEY", "~/.ssh/to_trijya8")))
    status_in: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_STATUS_IN", "")))

    @property
    def db(self) -> Path:
        return self.home / "watch.db"

    @property
    def quarantine(self) -> Path:
        return self.home / "quarantine"

    @property
    def status(self) -> Path:
        return self.home / "status.json"


def read_env(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


def _parse(v) -> datetime | None:
    if not v:
        return None
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None


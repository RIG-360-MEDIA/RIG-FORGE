"""Local sqlite state, quarantine files and PDF text extraction."""
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import subprocess
import urllib.parse
from pathlib import Path
from common import Settings, log


SCHEMA = """
CREATE TABLE IF NOT EXISTS seen (
  url TEXT PRIMARY KEY, source TEXT NOT NULL, words TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
  sha256 TEXT, etag TEXT, last_modified TEXT, last_fetch TEXT, baseline INTEGER NOT NULL DEFAULT 0, error TEXT
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, first_check TEXT, last_check TEXT, last_ok TEXT, failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, links INTEGER, max_links INTEGER
);
CREATE TABLE IF NOT EXISTS outbox (
  sha256 TEXT PRIMARY KEY, item TEXT NOT NULL, created TEXT NOT NULL, posted TEXT, result TEXT
);
CREATE TABLE IF NOT EXISTS checks_outbox (id TEXT PRIMARY KEY, report TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alerts (key TEXT PRIMARY KEY, since TEXT NOT NULL, last_sent TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS robots_errors (base TEXT PRIMARY KEY, since TEXT NOT NULL, last TEXT NOT NULL, error TEXT);
"""


def open_db(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(str(path), timeout=30)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


# ---------------------------------------------------------------- files


def safe_name(url: str) -> str:
    name = urllib.parse.unquote(urllib.parse.urlsplit(url).path.rsplit("/", 1)[-1]) or "document.pdf"
    name = re.sub(r"[^\w.\- ()]+", "_", name, flags=re.UNICODE).strip(" ._") or "document"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    return name[:150]


def quarantine_path(settings: Settings, sha: str) -> Path:
    return settings.quarantine / sha[:2] / f"{sha}.pdf"


def store_quarantine(settings: Settings, body: bytes) -> tuple[str, Path]:
    if not body.startswith(b"%PDF"):
        raise ValueError("not a PDF (no %PDF header)")
    sha = hashlib.sha256(body).hexdigest()
    dest = quarantine_path(settings, sha)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        tmp = dest.with_suffix(".part")
        tmp.write_bytes(body)
        os.chmod(tmp, 0o640)
        tmp.replace(dest)
    return sha, dest


def extract_text(settings: Settings, pdf: Path) -> str:
    """First pages as forge-ingest reads them (OCR, Kruti Dev conversion). Empty on failure (the reviewer still sees the file)."""
    try:
        res = subprocess.run(
            [settings.ingest_python, "-m", "forge_ingest", "extract", "--file", str(pdf), "--pages", str(settings.extract_pages)],
            cwd=settings.ingest_dir, capture_output=True, timeout=900, check=False,
        )
        if res.returncode != 0:
            log(f"  extract failed ({res.returncode}): {res.stderr.decode('utf-8', 'replace')[-300:]}")
            return ""
        return json.loads(res.stdout.decode("utf-8"))["text"]
    except (OSError, subprocess.TimeoutExpired, ValueError, KeyError) as e:
        log(f"  extract failed: {type(e).__name__}: {str(e)[:200]}")
        return ""


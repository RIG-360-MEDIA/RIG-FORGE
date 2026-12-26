#!/usr/bin/env python3
"""Second copy of the chat pictures and files, on t8 (run by media-backup.sh).

The app lists every stored object the database still refers to, with a signed
download link (GET /api/cron/media-manifest). New ones are downloaded and go
straight into age, so no plaintext reaches the disk. Files get random names;
~/forge-backups/media/index.json says which is which (key, size, SHA-256 of the
plain file), with an encrypted copy beside it.

A file the app no longer lists is removed 30 days later. Nothing is removed when
the list is empty, more than 20 % smaller than the last good one, or incomplete;
after a real big clean-up a person accepts it once with --accept-smaller.

Settings: ~/forge-ops/monitor.env (APP_URL, MEDIA_BACKUP_SECRET), read here and never put
on a command line. Encryption: backup-age.sh (media-backup.sh loads it). Status
for the monitor: ~/forge-ops/media-backup-status.json.

Usage: media_backup.py                    nightly copy; on Sundays also --check
       media_backup.py --check            unlock 20 random files, compare checksums
       media_backup.py --accept-smaller   take a much smaller list as true
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import random
import secrets
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

GRACE_DAYS = 30
SHRINK_LIMIT = 0.2
SAMPLE = 20
GONE_ALLOWED = 10
GIVE_UP_AFTER = 20  # failed downloads in a row
SAVE_EVERY = 25
AGE_HEADER = b"age-encryption.org/v1"
AGENT = "forge-media-backup"


@dataclass(frozen=True)
class Config:
    app_url: str
    secret: str
    root: Path
    status: Path
    recipient: str  # age recipients file
    age_cmd: list[str]
    decrypt_cmd: list[str] | None  # ciphertext on stdin -> plaintext on stdout


class BackupError(Exception):
    """Its text goes to the status file and to Telegram: never a key or a link."""


class Gone(Exception):
    """The store no longer has the object."""


# ── network ────────────────────────────────────────────────────────────────

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # the secret must not follow one
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def safe_url(url: str) -> bool:
    parts = urllib.parse.urlsplit(url)
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost"))


def why(e: Exception) -> str:
    return f"HTTP {e.code}" if isinstance(e, urllib.error.HTTPError) else e.__class__.__name__


def manifest_pages(cfg: Config):
    """Yields the items of every page; raises unless the list was read to its end."""
    if not safe_url(cfg.app_url):
        raise BackupError("APP_URL must be https")
    cursor, seen = "", set()
    while cursor is not None:
        if cursor in seen:
            raise BackupError("the list repeats a page")
        seen.add(cursor)
        url = f"{cfg.app_url.rstrip('/')}/api/cron/media-manifest?{urllib.parse.urlencode({'cursor': cursor})}"
        req = urllib.request.Request(url, headers={"x-media-backup-secret": cfg.secret, "user-agent": AGENT})
        try:
            with OPENER.open(req, timeout=150) as r:
                data = json.loads(r.read())["data"]
            items = [(str(i["key"]), str(i["url"])) for i in data["items"]]
            cursor = data["nextCursor"]
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as e:
            raise BackupError(f"could not read the list of files: {why(e)}") from None
        yield items


def fetch_encrypted(cfg: Config, url: str, out: Path) -> tuple[int, str]:
    """Download straight into age -> out. Returns size and SHA-256 of the plain file."""
    if not safe_url(url):
        raise BackupError("download link is not https")
    part = out.with_suffix(".part")
    digest, size = hashlib.sha256(), 0
    try:
        with OPENER.open(urllib.request.Request(url, headers={"user-agent": AGENT}), timeout=300) as r:
            expected = r.headers.get("Content-Length")
            age = subprocess.Popen([*cfg.age_cmd, "-R", cfg.recipient, "-o", str(part)], stdin=subprocess.PIPE)
            try:
                while block := r.read(1 << 20):
                    digest.update(block)
                    size += len(block)
                    age.stdin.write(block)
                age.stdin.close()
                if age.wait() != 0:
                    raise BackupError("encryption failed")
            finally:
                if age.poll() is None:
                    age.kill()
                    age.wait()
        if expected is not None and size != int(expected):
            raise BackupError("download cut short")
        with part.open("rb") as f:
            if f.read(len(AGE_HEADER)) != AGE_HEADER:
                raise BackupError("encryption failed")
        part.chmod(0o600)
        os.replace(part, out)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise Gone from None
        raise
    finally:
        part.unlink(missing_ok=True)
    return size, digest.hexdigest()


# ── files ──────────────────────────────────────────────────────────────────

def read_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=1))
    tmp.chmod(0o600)
    os.replace(tmp, path)


def load_index(root: Path) -> dict:
    path = root / "index.json"
    if not path.exists():
        if any((root / "files").glob("*.age")):
            raise BackupError("index.json is missing but files are stored: restore it from index.json.age")
        return {"files": {}, "lastListed": 0}
    index = read_json(path)
    if not isinstance(index.get("files"), dict):
        raise BackupError("index.json is unreadable: restore it from index.json.age")
    return index


def save_index(cfg: Config, index: dict) -> None:
    write_json(cfg.root / "index.json", index)


def seal_index(cfg: Config) -> None:
    part = cfg.root / "index.json.age.part"
    done = subprocess.run([*cfg.age_cmd, "-R", cfg.recipient, "-o", str(part)], input=(cfg.root / "index.json").read_bytes())
    if done.returncode != 0:
        part.unlink(missing_ok=True)
        raise BackupError("encrypting the index failed")
    os.replace(part, cfg.root / "index.json.age")


# ── copy ───────────────────────────────────────────────────────────────────

def copy_new(cfg: Config, index: dict, counts: dict) -> set[str]:
    """Downloads what is listed and not held yet. Returns every listed key."""
    listed: set[str] = set()
    files, store, in_a_row = index["files"], cfg.root / "files", 0
    for items in manifest_pages(cfg):
        for key, url in items:  # page by page: the links live for an hour
            if key in listed:
                continue
            listed.add(key)
            held = files.get(key)
            if held and (store / held["name"]).is_file():
                continue
            name = f"{secrets.token_hex(16)}.age"
            counts["tried"] += 1
            try:
                size, sha = fetch_encrypted(cfg, url, store / name)
            except Gone:
                counts["gone"] += 1
                continue
            except (BackupError, OSError, http.client.HTTPException, ValueError) as e:
                counts["failed"] += 1
                counts["why"] = str(e) if isinstance(e, BackupError) else why(e)
                in_a_row += 1
                if in_a_row >= GIVE_UP_AFTER:
                    raise BackupError(f"gave up after {in_a_row} failed downloads in a row: {counts['why']}") from None
                continue
            in_a_row = 0
            files[key] = {"name": name, "size": size, "sha256": sha, "savedAt": counts["at"]}
            counts["new"] += 1
            if counts["new"] % SAVE_EVERY == 0:
                save_index(cfg, index)
    return listed


def remove_old(cfg: Config, index: dict, listed: set[str], at: datetime) -> int:
    """Removes what has been off the list for GRACE_DAYS. Call only with a complete, plausible list."""
    files, store, removed = index["files"], cfg.root / "files", 0
    limit = at - timedelta(days=GRACE_DAYS)
    for key in list(files):
        entry = files[key]
        if key in listed:
            entry.pop("missingSince", None)
            continue
        entry.setdefault("missingSince", at.isoformat())
        if datetime.fromisoformat(entry["missingSince"]) <= limit:
            (store / entry["name"]).unlink(missing_ok=True)
            del files[key]
            removed += 1
    # A run that was killed can leave a file the index does not know.
    known = {e["name"] for e in files.values()}
    for f in store.glob("*.age"):
        if f.name not in known and f.stat().st_mtime <= limit.timestamp():
            f.unlink()
            removed += 1
    return removed


def finish(cfg: Config, at: datetime, error: str | None, **fields) -> dict:
    before = read_json(cfg.status)
    status = {"ok": error is None, "at": at.isoformat(), **fields,
              "lastSuccess": at.isoformat() if error is None else before.get("lastSuccess")}
    if error:
        status["error"] = error
    if "check" in before:
        status["check"] = before["check"]
    write_json(cfg.status, status)
    return status


def run(cfg: Config, at: datetime, accept_smaller: bool = False) -> dict:
    counts = {"new": 0, "gone": 0, "failed": 0, "tried": 0, "why": "", "at": at.isoformat()}
    removed, index, error = 0, None, None
    try:
        if not cfg.recipient or not Path(cfg.recipient).is_file():
            raise BackupError("no age recipient file: refusing to copy without encryption")
        if not cfg.secret:
            raise BackupError("MEDIA_BACKUP_SECRET missing in monitor.env")
        (cfg.root / "files").mkdir(parents=True, exist_ok=True)
        for d in (cfg.root, cfg.root / "files"):
            d.chmod(0o700)
        for part in (cfg.root / "files").glob("*.part"):
            part.unlink()
        index = load_index(cfg.root)
        last = index.get("lastListed", 0)
        listed = copy_new(cfg, index, counts)
        if not listed:
            raise BackupError("the list of files is empty: nothing removed")
        if not accept_smaller and len(listed) < last * (1 - SHRINK_LIMIT):
            raise BackupError(f"the list is much smaller ({len(listed)}, last time {last}): nothing removed; "
                              "if that is right, run media-backup.sh --accept-smaller once")
        removed = remove_old(cfg, index, listed, at)
        index["lastListed"] = len(listed)
        if counts["failed"]:
            raise BackupError(f"{counts['failed']} files not copied: {counts['why']}")
        gone = counts["gone"]
        if gone and (gone > max(GONE_ALLOWED, len(listed) * 0.02) or (gone >= 3 and gone == counts["tried"])):
            raise BackupError(f"{gone} listed files are not in the store")
    except BackupError as e:
        error = str(e)
    except Exception as e:  # noqa: BLE001 - a status must always be written
        error = f"stopped: {e.__class__.__name__}"
    if index is not None:
        try:
            save_index(cfg, index)
            seal_index(cfg)
        except (BackupError, OSError) as e:
            error = error or f"index not saved: {e.__class__.__name__}"
    files = (index or {}).get("files") or {}
    return finish(cfg, at, error, files=len(files), bytes=sum(e["size"] for e in files.values()),
                  new=counts["new"], removed=removed, gone=counts["gone"])


# ── check ──────────────────────────────────────────────────────────────────

def unlocks(cfg: Config, path: Path, want: str) -> bool:
    """Does the stored file unlock to the recorded checksum? The plain bytes stay in memory."""
    digest = hashlib.sha256()
    try:
        with path.open("rb") as src, subprocess.Popen(cfg.decrypt_cmd, stdin=src, stdout=subprocess.PIPE) as p:
            while block := p.stdout.read(1 << 20):
                digest.update(block)
    except OSError:
        return False
    return p.returncode == 0 and digest.hexdigest() == want


def check(cfg: Config, at: datetime, sample: int = SAMPLE) -> dict:
    result = {"ok": False, "at": at.isoformat(), "checked": 0, "bad": 0}
    try:
        entries = list(load_index(cfg.root)["files"].values())
        if not cfg.decrypt_cmd:
            raise BackupError("RESTORE_AGE_DECRYPT is not set")
        if not entries:
            raise BackupError("nothing is stored yet")
        chosen = random.sample(entries, min(sample, len(entries)))
        bad = sum(not unlocks(cfg, cfg.root / "files" / e["name"], e["sha256"]) for e in chosen)
        result.update(ok=bad == 0, checked=len(chosen), bad=bad)
    except BackupError as e:
        result["error"] = str(e)
    status = {**read_json(cfg.status), "check": result}
    write_json(cfg.status, status)
    return status


# ── main ───────────────────────────────────────────────────────────────────

def config_from_env() -> Config:
    from forge_monitor import MONITOR_ENV, OPS, read_env

    env = read_env(MONITOR_ENV)
    decrypt = os.environ.get("RESTORE_AGE_DECRYPT", "")
    return Config(
        app_url=env.get("APP_URL", "https://rig-forge.onrender.com"),
        secret=env.get("MEDIA_BACKUP_SECRET", ""),
        root=Path(os.environ.get("MEDIA_BACKUP_DIR", Path.home() / "forge-backups" / "media")),
        status=OPS / "media-backup-status.json",
        recipient=os.environ.get("BACKUP_AGE_RECIPIENT_FILE", ""),
        age_cmd=[os.environ.get("BACKUP_AGE_BIN") or "age"],
        decrypt_cmd=["sh", "-c", decrypt] if decrypt else None,
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="unlock a sample and compare checksums")
    ap.add_argument("--accept-smaller", action="store_true", help="the much smaller list is right")
    args = ap.parse_args()
    os.umask(0o077)
    cfg, at = config_from_env(), datetime.now(timezone.utc)
    ok = True
    if not args.check:
        # backup-age.sh sets BACKUP_AGE_ERROR when the key setup is wrong.
        problem = os.environ.get("BACKUP_AGE_ERROR")
        status = finish(cfg, at, problem) if problem else run(cfg, at, args.accept_smaller)
        ok = status["ok"]
        print(f"[{at.isoformat(timespec='seconds')}] media backup {'ok' if ok else 'FAILED'}: "
              f"{status.get('files', 0)} files, {status.get('new', 0)} new, {status.get('removed', 0)} removed"
              + (f"; {status['error']}" if not ok else ""))
    if args.check or (ok and at.weekday() == 6):
        result = check(cfg, at)["check"]
        print(f"[{at.isoformat(timespec='seconds')}] media check {'ok' if result['ok'] else 'FAILED'}: "
              f"{result['checked']} unlocked, {result['bad']} bad {result.get('error', '')}")
        ok = ok and result["ok"]
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

"""Backup, restore, and the check that a backup is whole. One backup covers every database on the server.

A base copy is taken now and then; between base copies the server itself keeps every change in the log folder.
Signing keys and stored vectors are in no backup on purpose: keys live in their own files, vectors can be made again.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import time
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from psycopg import sql

from . import secrets_store
from .config import ConfigError, Settings
from .db import admin

LABEL = re.compile(r"^[a-z0-9-]{1,30}$")
LOG_NAME = re.compile(r"^[0-9A-F]{24}$")
SERVER_ID = re.compile(r'"System-Identifier":\s*(\d+)')
TEST = "-test"  # what tests take: never counted as a backup


class BackupError(RuntimeError):
    """The backup or the restore did not work, or must not go ahead."""


@dataclass(frozen=True)
class Place:
    programs: Path  # folder with the Postgres programs
    base: Path  # base copies
    log: Path  # every change since, written by the server itself

    @staticmethod
    def from_env() -> "Place":
        folder, programs = os.environ.get("FORGE_BACKUP_DIR"), os.environ.get("FORGE_PG_BIN")
        if not folder or not programs:
            raise ConfigError("FORGE_BACKUP_DIR and FORGE_PG_BIN are needed")
        return Place(Path(programs), Path(folder) / "base", Path(folder) / "wal")


@dataclass(frozen=True)
class Server:
    programs: Path
    data: Path

    def stop(self) -> None:
        _run([self.programs / "pg_ctl", "-D", self.data, "-m", "fast", "-w", "stop"])


def _run(command: Sequence[object], *, password: str | None = None) -> str:
    env = {**os.environ, **({"PGPASSWORD": password} if password else {})}
    done = subprocess.run([str(part) for part in command], env=env, capture_output=True, text=True, check=False)
    if done.returncode != 0:
        raise BackupError(f"{Path(str(command[0])).name} failed: {(done.stderr or done.stdout).strip()[-800:]}")
    return done.stdout


def _sha256(file: Path) -> str:
    with file.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def copies_of(place: Place) -> list[Path]:
    """The finished backups, the oldest first. Copies that a test took are none."""
    if not place.base.is_dir():
        return []
    return sorted(d for d in place.base.iterdir() if d.is_dir() and not d.name.endswith((".unfinished", TEST)))


def _only_this_server(settings: Settings, place: Place) -> None:
    """Two servers in one folder: the clean-up would then drop the good copies of one for the copies of the other."""
    with admin(settings, autocommit=True) as con:
        mine = str(con.execute("SELECT system_identifier FROM pg_control_system()").fetchone()[0])
    for manifest in place.base.glob("*/backup_manifest"):
        with manifest.open(encoding="utf8") as file:
            found = SERVER_ID.search(file.read(2000))
        if found and found[1] != mine:
            raise BackupError(f"this folder holds the backups of another server: {manifest.parent.name}")


def take(settings: Settings, place: Place, *, label: str = "daily") -> Path:
    """A base copy of the running server. It only gets its final name when it is complete and checked."""
    if not LABEL.match(label):
        raise BackupError("a label has only small letters, digits and -")
    target = place.base / f"{datetime.now(timezone.utc):%Y%m%dT%H%M%S}-{label}"
    unfinished = target.with_name(target.name + ".unfinished")
    _only_this_server(settings, place)
    place.base.mkdir(parents=True, exist_ok=True)
    try:
        _run([place.programs / "pg_basebackup", "-h", settings.pg_host, "-p", settings.pg_port, "-U", settings.admin_user,
              "-D", unfinished, "-F", "tar", "--gzip", "-X", "stream", "--checkpoint=fast", "--no-password"],
             password=secrets_store.read_file(settings.admin_password_file))
        files = {file.name: {"bytes": file.stat().st_size, "sha256": _sha256(file)} for file in sorted(unfinished.iterdir())}
        (unfinished / "forge.json").write_text(json.dumps({"taken": target.name, "files": files}, indent=1), encoding="utf8")
        check(place, unfinished)
        unfinished.rename(target)
    except BaseException:
        shutil.rmtree(unfinished, ignore_errors=True)
        raise
    return target


def check(place: Place, backup: Path) -> None:
    """Is every file still exactly what was written, and does Postgres itself accept the copy?"""
    try:
        noted = json.loads((backup / "forge.json").read_text(encoding="utf8"))["files"]
    except (OSError, ValueError, KeyError) as problem:
        raise BackupError(f"{backup.name} has no list of its files") from problem
    for name, facts in noted.items():
        file = backup / name
        if not file.is_file() or file.stat().st_size != facts["bytes"] or _sha256(file) != facts["sha256"]:
            raise BackupError(f"{backup.name} is damaged: {name}")
    _run([place.programs / "pg_verifybackup", "-n", "-F", "tar", "-i", "forge.json", backup])


def push_log(settings: Settings, place: Place, *, wait_seconds: int = 60) -> None:
    """Make the server hand over the newest changes now, and wait until they are safely in the log folder."""
    with admin(settings, autocommit=True) as con:
        con.execute("SELECT pg_create_restore_point('forge push')")
        name = con.execute("SELECT pg_walfile_name(pg_switch_wal())").fetchone()[0]
        until = time.monotonic() + wait_seconds
        while time.monotonic() < until:
            last, failed = con.execute(
                "SELECT last_archived_wal, last_failed_time > coalesce(last_archived_time, '-infinity') FROM pg_stat_archiver").fetchone()
            if last and LOG_NAME.match(last) and last >= name:
                return
            if failed:
                raise BackupError("the server cannot write to the log folder")
            time.sleep(0.5)
    raise BackupError("the log folder did not get the newest changes in time")


def restore(settings: Settings, place: Place, backup: Path, target: Path, port: int, *, until: datetime | None = None) -> Server:
    """Bring a backup back as a second server on another port. Never touches the original or its log folder."""
    if port == settings.pg_port:
        raise BackupError("a restored copy needs its own port")
    if target.exists() and any(target.iterdir()):
        raise BackupError(f"{target} is not empty")
    check(place, backup)
    target.mkdir(parents=True, exist_ok=True)
    target.chmod(0o700)
    with tarfile.open(backup / "base.tar.gz") as tar:
        tar.extractall(target, filter="tar")
    with tarfile.open(backup / "pg_wal.tar.gz") as tar:
        tar.extractall(target / "pg_wal", filter="tar")
    lines = {
        "port": str(port),
        "listen_addresses": "127.0.0.1",
        "unix_socket_directories": "",
        "cluster_name": f"restored-{port}",
        # The two lines that protect the original: the copy never writes its own changes into the shared log folder.
        "archive_mode": "off",
        "archive_command": "",
        "restore_command": f'cp "{place.log}/%f" "%p"',
        # Follow only the history this backup belongs to. A stray history file from some other copy must not lead it away.
        "recovery_target_timeline": "current",
        "recovery_target_action": "promote",
        **({"recovery_target_time": until.isoformat()} if until else {}),
    }
    with (target / "postgresql.auto.conf").open("a", encoding="utf8") as conf:
        for name, value in lines.items():
            quoted = value.replace("'", "''")
            conf.write(f"{name} = '{quoted}'\n")
    (target / "recovery.signal").touch()
    server = Server(place.programs, target)
    _run([place.programs / "pg_ctl", "-D", target, "-l", target / "restore.log", "-w", "-t", "600", "start"])
    _wait_until_open(replace(settings, pg_port=port))
    return server


def _wait_until_open(settings: Settings, wait_seconds: int = 600) -> None:
    end = time.monotonic() + wait_seconds
    while time.monotonic() < end:
        try:
            with admin(settings) as con:
                if not con.execute("SELECT pg_is_in_recovery()").fetchone()[0]:
                    return
        except psycopg.OperationalError:
            pass  # still starting; the time limit below reports it if this never ends
        time.sleep(0.5)
    raise BackupError("the restored server did not open in time")


def fingerprints(settings: Settings, database: str) -> dict[str, tuple[int, str]]:
    """Row count and content mark of every table, to prove that two databases hold the same."""
    found: dict[str, tuple[int, str]] = {}
    with admin(settings, database) as con:
        tables = [r[0] for r in con.execute(
            "SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 1")]
        for table in tables:
            found[table] = con.execute(sql.SQL(
                "SELECT count(*), coalesce(md5(string_agg(m, '' ORDER BY m)), '') FROM (SELECT md5(t::text) AS m FROM {} t) q"
            ).format(sql.Identifier(table))).fetchone()
    return found


def prune(place: Place, *, daily: int = 7, weekly: int = 4) -> list[str]:
    """Keep the newest daily copies and one a week before that. The log is cut only up to the oldest copy we keep."""
    copies = copies_of(place)[::-1]
    keep, weeks = copies[:daily], set()
    for copy in copies[daily:]:
        week = datetime.strptime(copy.name[:8], "%Y%m%d").strftime("%G-%V")
        if week not in weeks and len(weeks) < weekly:
            weeks.add(week)
            keep.append(copy)
    dropped = [copy for copy in copies if copy not in keep]
    for copy in dropped:
        shutil.rmtree(copy)
    if keep:
        _cut_log(place, min(keep))
    return [copy.name for copy in dropped]


def _cut_log(place: Place, oldest: Path) -> None:
    _run([place.programs / "pg_archivecleanup", place.log, start_segment(oldest)])


def start_segment(copy: Path) -> str:
    """The first change file a base copy needs."""
    with tarfile.open(copy / "base.tar.gz") as tar:
        label = tar.extractfile("backup_label")
        if label is None:
            raise BackupError(f"{copy.name} has no start mark")
        start = re.search(r"\(file ([0-9A-F]{24})\)", label.read().decode())
    if not start:
        raise BackupError(f"{copy.name} has no start mark")
    return start.group(1)

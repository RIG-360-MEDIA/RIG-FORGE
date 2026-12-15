"""Build lock for t3 index builds (plan ST0.02.04 HOW c, red-team RT-P0A-14a).

A build that can change what production serves holds a row in public."ForgeBuildLock"
from start to end, with a heartbeat every few minutes; scripts/deploy-check.mjs refuses
forward deploys while an unreleased row exists (and reports it as stale after 30 minutes
without a heartbeat).

    from rag_core import build_lock
    with build_lock.hold(kind="S1.02 bylaws build dev_x"):
        ... build ...

FORGE_BUILD_LOCK_URL is a Postgres URL for a role that may INSERT/UPDATE that table
only. When it is not set, no lock is taken and a warning is printed: builds of dev_
collections (never served) may run that way; a build that feeds a live alias must set it.
The statements run through psql with the values as psql variables (never spliced into
SQL) and the password in PGPASSWORD (never on the command line).
"""
from __future__ import annotations

import contextlib
import os
import socket
import subprocess
import sys
import threading
import time
import uuid
from urllib.parse import parse_qs, unquote, urlparse

TAKE = ('INSERT INTO public."ForgeBuildLock" ("id", "kind", "holder") '
        "VALUES (:'id', :'kind', :'holder')")
BEAT = 'UPDATE public."ForgeBuildLock" SET "heartbeatAt" = CURRENT_TIMESTAMP WHERE "id" = :\'id\' AND "releasedAt" IS NULL'
RELEASE = 'UPDATE public."ForgeBuildLock" SET "releasedAt" = CURRENT_TIMESTAMP WHERE "id" = :\'id\''
HEARTBEAT_S = 300


def pg_env(url: str) -> dict[str, str]:
    """libpq environment for a postgres:// URL (the password never reaches argv)."""
    u = urlparse(url)
    if u.scheme not in ("postgres", "postgresql"):
        raise ValueError("FORGE_BUILD_LOCK_URL must be a postgres:// URL")
    env = {"PGHOST": u.hostname or "", "PGPORT": str(u.port or 5432),
           "PGUSER": unquote(u.username or ""), "PGPASSWORD": unquote(u.password or ""),
           "PGDATABASE": (u.path or "/").lstrip("/") or "postgres"}
    mode = parse_qs(u.query).get("sslmode")
    if mode:
        env["PGSSLMODE"] = mode[0]
    return env


def psql_runner(sql: str, params: dict[str, str], env: dict[str, str]) -> None:
    args = ["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1"]
    for k, v in params.items():
        args += ["-v", f"{k}={v}"]
    subprocess.run(args, input=sql + ";\n", text=True, check=True, timeout=60,
                   env={**os.environ, **env}, stdout=subprocess.DEVNULL)


class BuildLock:
    def __init__(self, url: str, kind: str, holder: str | None = None, runner=psql_runner, heartbeat_s: int = HEARTBEAT_S):
        self.env = pg_env(url)
        self.id = f"build-{uuid.uuid4().hex[:16]}"
        self.kind = kind
        self.holder = holder or socket.gethostname()
        self.run = runner
        self.heartbeat_s = heartbeat_s
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def beat(self) -> None:
        self.run(BEAT, {"id": self.id}, self.env)

    def _loop(self) -> None:
        while not self._stop.wait(self.heartbeat_s):
            try:
                self.beat()
            except Exception as e:  # a missed beat is reported; the lock goes stale and deploy-check says so
                print(f"build_lock: heartbeat failed: {type(e).__name__}", file=sys.stderr, flush=True)

    def __enter__(self) -> "BuildLock":
        self.run(TAKE, {"id": self.id, "kind": self.kind, "holder": self.holder}, self.env)
        print(f"build_lock: took {self.id} ({self.kind})", flush=True)
        if self.heartbeat_s > 0:
            self._thread = threading.Thread(target=self._loop, daemon=True)
            self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)
        for attempt in range(3):
            try:
                self.run(RELEASE, {"id": self.id}, self.env)
                print(f"build_lock: released {self.id}", flush=True)
                return
            except Exception as e:
                print(f"build_lock: release failed ({type(e).__name__}), attempt {attempt + 1}/3", file=sys.stderr, flush=True)
                time.sleep(2)
        print(f"build_lock: {self.id} NOT released; deploys stay refused until it is cleared by hand", file=sys.stderr, flush=True)


@contextlib.contextmanager
def hold(kind: str, url: str | None = None, runner=psql_runner, heartbeat_s: int = HEARTBEAT_S):
    url = os.environ.get("FORGE_BUILD_LOCK_URL", "") if url is None else url
    if not url:
        print("build_lock: WARNING FORGE_BUILD_LOCK_URL not set; no build lock taken, deploy-check cannot see this build", file=sys.stderr, flush=True)
        yield None
        return
    with BuildLock(url, kind, runner=runner, heartbeat_s=heartbeat_s) as lock:
        yield lock

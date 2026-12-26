"""Build a search copy beside the others, or bring one up to date, then compare it with the database."""

from __future__ import annotations

import argparse
import logging
import os
import time
from collections.abc import Callable
from pathlib import Path

import psycopg
from qdrant_client import QdrantClient

from ..config import Settings
from ..db import login
from .compare import Report, compare
from .embed import OwnEmbedder
from .store import IndexStore
from .worker import Embedder, Worker, home_of


FEWEST, MOST = 4, 256  # files of one round
SHORT, LONG = 20.0, 60.0  # seconds; a claim on a file runs out after ten minutes


def next_share(many: int, seconds: float) -> int:
    """Asking what is waiting costs the same for four files as for hundreds, and is slow while much waits: small files are taken in large rounds, large papers in small ones."""
    if seconds < SHORT:
        return min(MOST, many * 2)
    return max(FEWEST, many // 4) if seconds > LONG else many


def open_store(con: psycopg.Connection, database: str, build: str) -> IndexStore:
    client = QdrantClient(url=os.environ["FORGE_QDRANT_URL"], api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(),
                          check_compatibility=False, timeout=60)
    return IndexStore(client, f"{database}__{build}", home_of(con))


def bring_up(con: psycopg.Connection, store: IndexStore, embedder: Embedder, name: str, dims: int, *, compare_only: bool = False,
             tell: Callable[[str], None] = print) -> Report:
    """Make the build if it is new, write what is waiting, then compare everything with the database."""
    con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                (name, embedder.name, f"{name}:{embedder.name}"))
    number, made_with = con.execute("SELECT id, search_model FROM index_build WHERE name = %s", (name,)).fetchone()
    if made_with != embedder.name:
        raise ValueError(f"build {name} was made with {made_with}, not {embedder.name}")
    store.make(dims)
    worker, start, files = Worker(con, store, embedder, number), time.monotonic(), 0
    many = FEWEST
    while not compare_only:
        begun = time.monotonic()
        if not (taken := worker.run_once(many)):
            break
        files, many = files + taken, next_share(many, time.monotonic() - begun)
        tell(f"{files} files, {time.monotonic() - start:.0f}s")
    return compare(con, store, number)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("build", help="name of the build; the same name goes on with the same build")
    parser.add_argument("--model", default="e5-large")
    parser.add_argument("--device", help="cpu or cuda; without it FORGE_EMBED_DEVICE decides, and without that the processor (about 100 times slower)")
    parser.add_argument("--compare-only", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        embedder = OwnEmbedder(args.model, args.device)
        print(f"measuring with {args.model} on {embedder.device}", flush=True)
        store = open_store(con, args.database, args.build)
        report = bring_up(con, store, embedder, args.build, embedder.dims, compare_only=args.compare_only, tell=lambda line: print(line, flush=True))
    print(f"DONE {args.build}: {report}", flush=True)
    return 0 if report.clean else 1


if __name__ == "__main__":
    raise SystemExit(main())

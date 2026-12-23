"""Build a search copy beside the others, or bring one up to date, then compare it with the database."""

from __future__ import annotations

import argparse
import logging
import os
import time
from pathlib import Path

from qdrant_client import QdrantClient

from ..config import Settings
from ..db import login
from .compare import compare
from .embed import OwnEmbedder
from .store import IndexStore
from .worker import Worker, home_of


def open_store(con: object, database: str, build: str) -> IndexStore:
    client = QdrantClient(url=os.environ["FORGE_QDRANT_URL"], api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(),
                          check_compatibility=False, timeout=60)
    return IndexStore(client, f"{database}__{build}", home_of(con))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("build", help="name of the build; the same name goes on with the same build")
    parser.add_argument("--model", default="e5-large")
    parser.add_argument("--compare-only", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        embedder = OwnEmbedder(args.model)
        con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    (args.build, embedder.name, f"{args.build}:{embedder.name}"))
        row = con.execute("SELECT id, search_model FROM index_build WHERE name = %s", (args.build,)).fetchone()
        if row[1] != embedder.name:
            raise SystemExit(f"build {args.build} was made with {row[1]}, not {embedder.name}")
        store = open_store(con, args.database, args.build)
        store.make(embedder.dims)
        worker, start, files = Worker(con, store, embedder, row[0]), time.monotonic(), 0
        while not args.compare_only and (taken := worker.run_once(4)):
            files += taken
            print(f"{files} files, {time.monotonic() - start:.0f}s", flush=True)
        report = compare(con, store, row[0])
        print(f"DONE {args.build}: {files} files in {time.monotonic() - start:.0f}s, compared: {report}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

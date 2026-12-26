"""Keeps one index build in step with the database: take a file, read it fresh, write it, tick it off."""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Protocol

import psycopg
from psycopg import IsolationLevel

from .store import Entry, IndexStore
from .words import sparse_passage

log = logging.getLogger("forge.index")
TOGETHER = 2000  # texts that are measured in one go


class Embedder(Protocol):
    name: str
    dims: int

    def passages(self, texts: Sequence[str]) -> list[list[float]]: ...


class Brake(RuntimeError):
    """Too many files would leave the index. A person must look first."""


@dataclass(frozen=True)
class FileState:
    n: int
    entries: list[Entry]
    texts: list[str]


def home_of(con: psycopg.Connection) -> str:
    """Name of this very database server. A restored copy runs elsewhere, so it can never write to the working index."""
    row = con.execute(
        "SELECT concat_ws('/', current_setting('cluster_name'), current_setting('port'), current_database(), "
        "(SELECT firm_id FROM index_home()))"
    ).fetchone()
    return row[0]


def read_file(con: psycopg.Connection, file_hash: str) -> FileState:
    """Counter and entries come from the same moment, so the tick can never cover a change we did not read."""
    con.isolation_level = IsolationLevel.REPEATABLE_READ
    try:
        with con.transaction():
            row = con.execute("SELECT n FROM index_files_one(%s)", (file_hash,)).fetchone()
            rows = con.execute(
                "SELECT e.view_id, e.kind, e.body_hash, e.fields, w.body FROM index_entries(%s) e "
                "JOIN view w ON w.id = e.view_id WHERE e.look IS NULL ORDER BY e.view_id",
                (file_hash,),
            ).fetchall()
    finally:
        con.isolation_level = None
    fronts = [r[3].pop("front", "") for r in rows]  # words of a card: they go into the numbers, never into the search engine as they are
    return FileState(
        n=row[0] if row else 0,
        entries=[Entry(view_id=r[0], kind=r[1], body_hash=r[2], fields=r[3]) for r in rows],
        texts=[f"{front}\n{r[4]}" if front else r[4] for front, r in zip(fronts, rows, strict=True)],
    )


class Worker:
    def __init__(self, con: psycopg.Connection, store: IndexStore, embedder: Embedder, build_id: int,
                 before_write: Callable[[str], None] | None = None) -> None:
        if not con.autocommit:
            raise ValueError("the worker needs an autocommit connection")
        self.con, self.store, self.embedder, self.build_id = con, store, embedder, build_id
        self.before_write = before_write  # tests use this to stop a worker at the worst moment

    def run_once(self, how_many: int = 16) -> int:
        """Returns how many files were taken, so the caller knows whether there is more."""
        taken = self.con.execute("SELECT hash, token FROM take_index(%s, %s)", (self.build_id, how_many)).fetchall()
        self._measure_together([file_hash for file_hash, _ in taken])
        for file_hash, token in taken:
            try:
                self._one(file_hash, token)
            except Brake:
                self.con.execute("SELECT fail_index(%s, %s, %s, 'brake')", (self.build_id, file_hash, token))
                log.error("index brake: too many files would leave the index")
            except Exception as problem:  # one bad file must not stop the others; the reason is kept with the file
                log.exception("index write failed")
                self.con.execute("SELECT fail_index(%s, %s, %s, %s)",
                                 (self.build_id, file_hash, token, f"{type(problem).__name__}: {problem}"))
        return len(taken)

    def run_until_quiet(self, rounds: int = 10_000) -> int:
        done = 0
        for _ in range(rounds):
            taken = self.run_once()
            if taken == 0:
                break
            done += taken
        return done

    def _one(self, file_hash: str, token: str) -> None:
        state = read_file(self.con, file_hash)
        if not state.entries:
            allowed = self.con.execute("SELECT index_may_empty(%s, %s)", (self.build_id, file_hash)).fetchone()[0]
            if not allowed:
                raise Brake
        meanings = self._meanings(state) if state.entries else []
        if self.before_write:
            self.before_write(file_hash)
        if state.entries:
            self.store.put(file_hash, state.n, state.entries, meanings, [sparse_passage(t) for t in state.texts])
        self.store.drop_older(file_hash, state.n)
        ticked = self.con.execute(
            "SELECT finish_index(%s, %s, %s, %s, %s)",
            (self.build_id, file_hash, state.n, token, len(state.entries)),
        ).fetchone()[0]
        if not ticked:
            # Someone else took over while we were slow. What we wrote may be old, so ask for one more look.
            self.con.execute("SELECT index_again(%s, 'slow worker')", ([file_hash],))

    def _measure_together(self, files: Sequence[str]) -> None:
        """The numbers of many small files at once: a graphics card is slow with six short texts at a time. They go into the store of numbers; every file is still written by itself."""
        if len(files) < 2:
            return
        try:
            entries: list[Entry] = []
            texts: list[str] = []
            for n, file_hash in enumerate(files, 1):
                state = read_file(self.con, file_hash)
                entries, texts = [*entries, *state.entries], [*texts, *state.texts]
                if entries and (len(entries) >= TOGETHER or n == len(files)):
                    self._meanings(FileState(0, entries, texts))
                    entries, texts = [], []
        except Exception:  # then each file makes its own, and the one that is at fault is named
            log.exception("measuring together failed")

    def _meanings(self, state: FileState) -> list[list[float]]:
        """Vectors are kept by text and model, so a new build does not pay twice for the same words."""
        hashes = [entry.body_hash for entry in state.entries]
        found = dict(self.con.execute(
            "SELECT body_hash, v FROM vector_cache WHERE model = %s AND body_hash = ANY(%s)",
            (self.embedder.name, hashes),
        ).fetchall())
        missing = {h: t for h, t in zip(hashes, state.texts, strict=True) if h not in found}
        if missing:
            fresh = self.embedder.passages(list(missing.values()))
            with self.con.cursor() as cur:
                cur.executemany(
                    "INSERT INTO vector_cache (model, body_hash, v) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    [(self.embedder.name, h, v) for h, v in zip(missing, fresh, strict=True)],
                )
            found.update(zip(missing, fresh, strict=True))
        return [found[h] for h in hashes]

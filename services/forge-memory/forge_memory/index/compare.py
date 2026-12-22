"""The nightly compare: is the index the same as the database? It mends by asking for a fresh look, never by guessing."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

import psycopg

from .store import BUCKETS, IndexStore, bucket, payload, same
from .worker import read_file


@dataclass
class Report:
    files: int = 0
    points: int = 0
    missing: list[str] = field(default_factory=list)
    extra: list[str] = field(default_factory=list)
    different: list[str] = field(default_factory=list)
    waiting: int = 0
    stopped: str | None = None
    newest: dict[str, int] = field(default_factory=dict)  # highest counter found in the index, for wrong files

    @property
    def wrong(self) -> set[str]:
        return {*self.missing, *self.extra, *self.different}

    @property
    def clean(self) -> bool:
        return not self.wrong and self.stopped is None


def compare(con: psycopg.Connection, store: IndexStore, build_id: int, *, mend: bool = True) -> Report:
    store.check_home()
    report = Report()
    files: dict[int, dict[str, tuple[int, int | None]]] = defaultdict(dict)
    for file_hash, n, done_n, _ in con.execute("SELECT hash, n, done_n, entries FROM index_files(%s)", (build_id,)):
        files[bucket(file_hash)][file_hash] = (n, done_n)
        report.files += 1
    known = sum(len(group) for group in files.values())
    total = store.count()
    if known == 0 and total > 0:
        report.stopped = "the database knows no files but the index is full"
        return report
    for number in range(BUCKETS):
        _compare_bucket(con, store, number, files.get(number, {}), report)
    leaving = len(set(report.extra))
    if leaving > 20 and leaving * 20 > max(known, 1):
        report.stopped = f"{leaving} files would leave the index: a person must look"
        return report
    if mend and report.wrong:
        wrong = sorted(report.wrong)
        con.execute("SELECT index_again(%s, 'compare', %s)", (wrong, [report.newest.get(h, 0) for h in wrong]))
    return report


def _compare_bucket(con: psycopg.Connection, store: IndexStore, number: int,
                    files: dict[str, tuple[int, int | None]], report: Report) -> None:
    held: dict[str, dict[int, dict]] = defaultdict(dict)
    for point_id, fields in store.points(number):
        held[fields.get("h", "?")][point_id] = fields
        report.points += 1
        file_hash = fields.get("h", "?")
        report.newest[file_hash] = max(report.newest.get(file_hash, 0), int(fields.get("n") or 0))
    for file_hash in sorted(set(held) - set(files)):
        report.extra.append(file_hash)
    for file_hash, (n, done_n) in files.items():
        if done_n != n:
            report.waiting += 1  # not a fault: the worker has not been here yet
            continue
        state = read_file(con, file_hash)
        if state.n != n:
            report.waiting += 1
            continue
        should = {entry.view_id: payload(file_hash, n, entry) for entry in state.entries}
        have = held.get(file_hash, {})
        if set(should) - set(have):
            report.missing.append(file_hash)
        elif set(have) - set(should):
            report.extra.append(file_hash)
        elif any(not same(should[k], have[k]) for k in should):
            report.different.append(file_hash)

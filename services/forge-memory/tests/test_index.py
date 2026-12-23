"""The search copy stays the same as the database, whatever goes wrong in between."""

from __future__ import annotations

import hashlib
import os
import threading
from pathlib import Path

import psycopg
import pytest

pytest.importorskip("qdrant_client")

from qdrant_client import QdrantClient, models as m  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.index.compare import compare  # noqa: E402
from forge_memory.index.run import bring_up  # noqa: E402
from forge_memory.index.store import IndexStore, WrongHome  # noqa: E402
from forge_memory.index.worker import Worker, home_of  # noqa: E402


class FakeEmbedder:
    """Vectors made from a fingerprint: enough to prove the plumbing, no graphics card needed."""

    name = "fake"
    dims = 8

    def __init__(self) -> None:
        self.asked = 0

    def passages(self, texts):
        self.asked += len(texts)
        return [[byte / 255 + 0.01 for byte in hashlib.sha256(t.encode()).digest()[:8]] for t in texts]


@pytest.fixture(scope="module")
def client() -> QdrantClient:
    url = os.environ.get("FORGE_QDRANT_URL")
    if not url:
        pytest.skip("no test search engine is set")
    return QdrantClient(url=url, api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(), check_compatibility=False, timeout=60)


class Index:
    def __init__(self, firm, client, name):
        self.firm, self.name = firm, name
        self.con = firm.login("worker")
        with admin(firm.settings, firm.database) as con:
            self.build = con.execute(
                "INSERT INTO index_build (name, search_model, made_from) VALUES (%s, 'fake', %s) RETURNING id", (name, name)).fetchone()[0]
        self.store = IndexStore(client, f"{firm.database}__{name}", home_of(self.con))
        self.store.make(8)
        self.embedder = FakeEmbedder()
        self.worker = Worker(self.con, self.store, self.embedder, self.build)

    def compare(self, **more):
        return compare(self.con, self.store, self.build, **more)

    def of(self, file_hash):
        found, _ = self.store.client.scroll(self.store.collection, limit=1000, with_payload=True, scroll_filter=m.Filter(
            must=[m.FieldCondition(key="h", match=m.MatchValue(value=file_hash))]))
        return {p.id: p.payload for p in found}


@pytest.fixture
def index(x, client, request):
    one = Index(x, client, request.node.name.removeprefix("test_")[:40])
    yield one
    one.store.drop()
    with admin(x.settings, x.database) as con:
        con.execute("DELETE FROM index_build WHERE id = %s", (one.build,))
    one.con.close()


def test_no_words_of_a_file_reach_the_search_engine(x, index):
    file_hash, _ = x.add_file("secret", "The fee is ninety lakh for Bluebird House", ["user:5"])
    index.worker.run_until_quiet()
    held = index.of(file_hash)
    assert len(held) == 1
    assert "Bluebird" not in str(held) and "ninety" not in str(held)
    assert next(iter(held.values()))["who"] == ["user:5"]
    assert index.compare().clean


def test_every_planted_fault_is_found_and_mended(x, index):
    files = [x.add_file(f"planted {n}", f"clause one of {n}\nclause two of {n}", ["group:staff"]) for n in range(8)]
    index.worker.run_until_quiet()
    assert index.compare().clean
    client, name = index.store.client, index.store.collection
    points = [sorted(index.of(h)) for h, _ in files]
    client.delete(name, m.PointIdsList(points=[points[0][0]]), wait=True)  # missing
    ghost = dict(index.of(files[1][0])[points[1][0]])
    client.upsert(name, [m.PointStruct(id=9_999_001, vector={}, payload=ghost)], wait=True)  # extra, known file
    client.upsert(name, [m.PointStruct(id=9_999_002, vector={}, payload={**ghost, "h": "nobody"})], wait=True)  # extra, unknown file
    client.set_payload(name, {"text": "old"}, points=[points[2][0]], wait=True)  # old text
    client.set_payload(name, {"who": ["group:everyone"]}, points=[points[3][0]], wait=True)  # wrong access
    client.set_payload(name, {"items": [1]}, points=[points[4][0]], wait=True)  # wrong item
    report = index.compare()
    assert set(report.missing) == {files[0][0]}
    assert set(report.extra) == {files[1][0], "nobody"}
    assert set(report.different) == {files[2][0], files[3][0], files[4][0]}
    index.worker.run_until_quiet()
    assert index.compare().clean
    assert index.of("nobody") == {}


def test_access_taken_away_during_a_parallel_build_stays_away_after_the_switch(x, client, index):
    file_hash, item = x.add_file("shared", "shared words", ["user:5", "user:6"])
    second = Index(x, client, "second")
    try:
        index.worker.run_until_quiet()
        second.worker.run_until_quiet()
        with x.login("loader") as con:
            con.execute("SELECT source_access(%s, %s)", (item, ["user:6"]))
        index.worker.run_until_quiet()  # only the build in use has been told
        assert next(iter(index.of(file_hash).values()))["who"] == ["user:6"]
        with admin(x.settings, x.database) as con:
            assert con.execute("SELECT index_open(%s), index_open(%s)", (index.build, second.build)).fetchone() == (0, 1)
        second.worker.run_until_quiet()
        assert next(iter(second.of(file_hash).values()))["who"] == ["user:6"]
    finally:
        second.store.drop()
        with admin(x.settings, x.database) as con:
            con.execute("DELETE FROM index_build WHERE id = %s", (second.build,))
        second.con.close()


def test_a_slow_worker_cannot_put_old_words_back(x, client, index):
    file_hash, _ = x.add_file("slow", "old words", ["group:staff"])
    index.worker.run_until_quiet()
    with x.login("worker") as con:
        con.execute("SELECT index_again(%s, 'test')", ([file_hash],))

    def meanwhile(taken: str) -> None:
        if taken != file_hash:
            return
        slow.before_write = None
        x.read_file(file_hash, "new words\nsecond new line", again=1)
        with admin(x.settings, x.database) as con:  # the slow worker's claim has run out
            con.execute("UPDATE index_claim SET until = now() - interval '1 second' WHERE hash = %s", (file_hash,))
        with x.login("worker") as other:
            Worker(other, index.store, FakeEmbedder(), index.build).run_until_quiet()

    slow = Worker(index.con, index.store, index.embedder, index.build, before_write=meanwhile)
    slow.run_until_quiet()
    texts = {p["text"] for p in index.of(file_hash).values()}
    assert texts == {hashlib.sha256(t.encode()).hexdigest() for t in ("new words", "second new line")}
    assert index.compare().clean


def test_two_writers_and_three_workers_end_with_the_last_words(x, client, index):
    files = [x.add_file(f"race {n}", f"start {n}", ["group:staff"]) for n in range(4)]
    errors: list[Exception] = []

    def write(offset: int) -> None:
        try:
            for turn in range(6):
                for number, (file_hash, item) in enumerate(files):
                    with x.login("loader") as con:
                        con.execute("SELECT source_access(%s, %s)", (item, [f"user:{offset}{turn}{number}"]))
        except Exception as problem:
            errors.append(problem)

    def follow() -> None:
        try:
            with x.login("worker") as con:
                worker = Worker(con, index.store, FakeEmbedder(), index.build)
                while not stop.is_set():
                    worker.run_once(2)
        except Exception as problem:
            errors.append(problem)

    stop = threading.Event()
    writers = [threading.Thread(target=write, args=(n,)) for n in (1, 2)]
    followers = [threading.Thread(target=follow) for _ in range(3)]
    for thread in writers + followers:
        thread.start()
    for thread in writers:
        thread.join(60)
    stop.set()
    for thread in followers:
        thread.join(60)
    assert not errors
    index.worker.run_until_quiet()
    with admin(x.settings, x.database) as con:
        for file_hash, item in files:
            truth = [r[0] for r in con.execute("SELECT who FROM item_access WHERE item_id = %s ORDER BY 1", (item,))]
            assert next(iter(index.of(file_hash).values()))["who"] == truth
    assert index.compare().clean


def test_after_a_restore_an_index_with_higher_counters_is_mended(x, index):
    file_hash, _ = x.add_file("restored", "words from the copy", ["user:5"])
    index.worker.run_until_quiet()
    point = next(iter(index.of(file_hash)))
    index.store.client.set_payload(index.store.collection, {"n": 500, "who": ["user:9"]}, points=[point], wait=True)
    assert index.compare().different == [file_hash]
    index.worker.run_until_quiet()
    assert index.of(file_hash)[point]["who"] == ["user:5"]
    assert index.compare().clean


def test_the_brake_stops_a_mass_removal(x, client, index):
    files = [x.add_file(f"brake {n}", f"brake words {n}", ["group:staff"]) for n in range(60)]
    index.worker.run_until_quiet()
    before = index.store.count()
    with admin(x.settings, x.database) as con:  # someone removes everything by mistake
        con.execute("UPDATE item SET deleted_at = now(), deleted_by = 'mistake' WHERE title LIKE 'brake %'")
    index.worker.run_until_quiet()
    assert before - index.store.count() <= 20
    with admin(x.settings, x.database) as con:
        assert con.execute("SELECT count(*) FROM index_claim WHERE build_id = %s AND error = 'brake'", (index.build,)).fetchone()[0] >= 40
        con.execute("UPDATE item SET deleted_at = NULL WHERE title LIKE 'brake %'")
        con.execute("DELETE FROM index_claim WHERE build_id = %s", (index.build,))
    index.worker.run_until_quiet()
    assert index.store.count() == before
    assert len(files) == 60


def test_an_empty_database_cannot_empty_the_index(y, x, client, index):
    x.add_file("stay", "these words stay", ["group:staff"])
    index.worker.run_until_quiet()
    held = index.store.count()
    with y.login("worker") as empty:
        with pytest.raises(WrongHome):
            compare(empty, IndexStore(client, index.store.collection, home_of(empty)), index.build)
    with admin(x.settings, x.database, autocommit=True) as con:
        con.execute("CREATE TABLE keep_files AS SELECT * FROM index_file")
        con.execute("DELETE FROM index_file")
        try:
            assert index.compare().stopped
        finally:
            con.execute("INSERT INTO index_file SELECT * FROM keep_files ON CONFLICT DO NOTHING")
            con.execute("DROP TABLE keep_files")
    assert index.store.count() == held


def test_the_same_words_are_paid_for_once(x, index):
    x.add_file("first copy", "exactly the same clause", ["group:staff"])
    index.worker.run_until_quiet()
    asked = index.embedder.asked
    x.add_file("second copy", "exactly the same clause", ["group:other"])
    index.worker.run_until_quiet()
    assert index.embedder.asked == asked


def test_a_quarantined_file_leaves_the_index(x, index):
    file_hash, _ = x.add_file("virus", "bad file words", ["group:staff"])
    index.worker.run_until_quiet()
    assert index.of(file_hash)
    with admin(x.settings, x.database) as con:
        con.execute("UPDATE original SET state = 'quarantined' WHERE hash = %s", (file_hash,))
        con.execute("SELECT index_again(%s, 'quarantine')", ([file_hash],))
    index.worker.run_until_quiet()
    assert index.of(file_hash) == {}


def test_the_index_login_cannot_do_more(x):
    with x.login("chat") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("SELECT * FROM index_entries('x')")


def test_the_runner_makes_a_build_fills_it_and_goes_on_where_it_was(x, client):
    """Only the worker's own login is used, as in real use."""
    file_hash, _ = x.add_file("runner", "first line of the runner file\nsecond line", ["user:1"])
    with x.login("worker") as con:
        store = IndexStore(client, f"{x.database}__runner", home_of(con))
        try:
            embedder, lines = FakeEmbedder(), []
            assert bring_up(con, store, embedder, "runner", 8, tell=lines.append).clean and lines
            asked = embedder.asked
            assert bring_up(con, store, embedder, "runner", 8).clean and embedder.asked == asked, "nothing new, nothing done"
            other = FakeEmbedder()
            other.name = "another model"
            with pytest.raises(ValueError, match="was made with fake"):
                bring_up(con, store, other, "runner", 8)
        finally:
            store.drop()
            with admin(x.settings, x.database) as boss:
                boss.execute("DELETE FROM index_build WHERE name = 'runner'")

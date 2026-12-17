"""Index-writer guard for hybrid collections (nas_indexer.write_plan / upsert), no NAS, Qdrant or rag-core:
python -m pytest test_index_writer_guard.py. Equivalent of tests/unit/index-guard.test.ts."""
import os
import re
import sys
import tempfile
import types
import urllib.error

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
TMP = tempfile.mkdtemp(prefix="nas-indexer-guard-test-")
os.environ["NAS_INDEXER_DB"] = os.path.join(TMP, "state.db")
os.environ["NAS_INDEXER_STATUS"] = os.path.join(TMP, "status.json")
os.environ["NAS_INDEXER_PDF_PASSWORDS_FILE"] = os.path.join(TMP, "none.txt")

if "connector" not in sys.modules:
    stub = types.ModuleType("connector")
    stub.SERVERS = {"WD": {}}
    stub.DENY_DIR = re.compile(r"(?i)^(\$recycle\.bin|#recycle)$")
    stub._readable = lambda t: bool(t and t.strip())
    stub.UNREADABLE_DOC_SHARE = 0.5
    stub._HAVE_OCR = False
    sys.modules["connector"] = stub

import nas_indexer as ni  # noqa: E402

DENSE_ONLY = {"config": {"params": {"vectors": {"size": 1024, "distance": "Cosine"}}}}
HYBRID = {"config": {"params": {"vectors": {"size": 1024, "distance": "Cosine"}, "sparse_vectors": {"bm25": {}}}}}
OTHER = {"config": {"params": {"vectors": {"size": 1024, "distance": "Cosine"}, "sparse_vectors": {"splade": {}}}}}
REGISTRY = {"docId": "D1", "familyId": "F1", "status": "in_force", "effectiveFrom": "2020-01-01", "year": 2020, "dateSource": "gazette",
            "superseded": False, "supersededById": None, "supersededByName": None, "amendedByNames": ["G.O. 12"], "latestInFamily": True,
            "copyOf": None, "jurisdictionState": "Uttarakhand", "jurisdictionCity": None, "docType": "bylaws", "registryReview": "approved"}


class Q:
    """Records every call; serves a collection config and stored payloads."""
    def __init__(self, info, info_error=None):
        self.info, self.info_error = info, info_error
        self.calls, self.puts, self.stored = [], [], {}

    def __call__(self, method, path, body=None):
        self.calls.append((method, path))
        if method == "GET":
            if self.info_error:
                raise self.info_error
            return {"result": self.info}
        if method == "POST" and path.endswith("/points"):
            return {"result": [{"id": i, "payload": self.stored[i]} for i in body["ids"] if i in self.stored]}
        if method == "PUT" and "/points?" in path:
            self.puts.append(body["points"])
            return {}
        return {}


@pytest.fixture
def env(monkeypatch):
    logs = []
    monkeypatch.setattr(ni, "log", lambda m: logs.append(m))
    monkeypatch.setattr(ni, "WRITE_SPARSE", False)
    monkeypatch.setattr(ni, "SPARSE_AVGDL", "")
    ni._INFO.clear()
    sparse_calls = []

    def sparse(texts, avgdl):
        sparse_calls.append((list(texts), avgdl))
        return [{"indices": [i + 1, i + 9], "values": [0.5, 0.25]} for i, _ in enumerate(texts)]
    monkeypatch.setattr(ni, "sparse_documents", sparse)

    def use(q):
        monkeypatch.setattr(ni, "qdrant", q)
        return q
    yield types.SimpleNamespace(use=use, logs=logs, sparse_calls=sparse_calls, mp=monkeypatch)
    ni._INFO.clear()


VEC = [0.1] * 4


def test_guard_refuses_dense_only_write_to_sparse_collection(env):
    q = env.use(Q(HYBRID))
    with pytest.raises(ni.WriteRefused) as e:
        ni.upsert("WD", "/b/a.pdf", ["one", "two"], [VEC, VEC])
    assert "sparse" in str(e.value).lower() and "RAG_INDEX_WRITE_SPARSE" in str(e.value)
    assert q.puts == []
    assert any("REFUSED" in m and ni.COLLECTION in m for m in env.logs)


def test_guard_allows_dense_only_write_to_dense_collection_unchanged_shape(env):
    q = env.use(Q(DENSE_ONLY))
    ni.upsert("WD", "/b/a.pdf", ["one", "two"], [VEC, VEC])
    assert len(q.puts) == 1 and len(q.puts[0]) == 2
    p = q.puts[0][0]
    assert p["vector"] == VEC
    assert sorted(p["payload"]) == ["chunkIndex", "fileName", "organizationId", "path", "server", "text"]
    assert env.sparse_calls == []
    assert not any(c[0] == "POST" for c in q.calls), "no extra read on the dense path"


def test_guard_flag_does_not_add_sparse_to_a_dense_collection(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(DENSE_ONLY))
    ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert q.puts[0][0]["vector"] == VEC and env.sparse_calls == []


def test_guard_refuses_when_sparse_vector_is_not_bm25_even_with_flag(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(OTHER))
    with pytest.raises(ni.WriteRefused):
        ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert q.puts == []


def test_guard_fails_closed_when_config_unreadable(env):
    q = env.use(Q(None, info_error=urllib.error.URLError("down")))
    with pytest.raises(ni.WriteRefused):
        ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert q.puts == [] and any("REFUSED" in m for m in env.logs)


def test_guard_caches_collection_info_and_does_not_cache_failures(env):
    q = env.use(Q(DENSE_ONLY))
    ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    ni.upsert("WD", "/b/b.pdf", ["one"], [VEC])
    assert [c for c in q.calls if c[0] == "GET"] == [("GET", f"/collections/{ni.COLLECTION}")]
    ni._INFO.clear()
    bad = env.use(Q(None, info_error=urllib.error.URLError("down")))
    with pytest.raises(ni.WriteRefused):
        ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert ni.COLLECTION not in ni._INFO
    good = env.use(Q(DENSE_ONLY))
    ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert len(good.puts) == 1 and bad.puts == []


def test_ensure_collection_refuses_a_sparse_collection_at_startup(env):
    env.use(Q(HYBRID))
    with pytest.raises(ni.WriteRefused):
        ni.ensure_collection()


def test_ensure_collection_ok_on_dense_collection(env):
    q = env.use(Q(DENSE_ONLY))
    ni.ensure_collection()
    assert any(c[0] == "PUT" and "/index" in c[1] for c in q.calls)


def test_sparse_path_writes_dense_and_bm25_together(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "85.5")
    q = env.use(Q(HYBRID))
    ni.upsert("WD", "/b/a.pdf", ["one two", "three four"], [[1, 0], [0, 1]])
    assert env.sparse_calls == [(["one two", "three four"], 85.5)]
    pts = [p for batch in q.puts for p in batch]
    assert pts[0]["vector"] == {"": [1, 0], "bm25": {"indices": [1, 9], "values": [0.5, 0.25]}}
    assert pts[1]["vector"]["bm25"]["indices"] == [2, 10]
    assert pts[0]["payload"]["textHash"] == ni.text_hash("one two")


def test_sparse_path_needs_avgdl_and_writes_nothing_without_it(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    q = env.use(Q(HYBRID))
    with pytest.raises(ni.SparseWriteFailed) as e:
        ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert "RAG_INDEX_SPARSE_AVGDL" in str(e.value)
    assert q.puts == [] and env.sparse_calls == []


def test_sparse_path_preserves_registry_fields_on_rewrite(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(HYBRID))
    pid = ni.point_id("WD", "/b/a.pdf", 0)
    q.stored[pid] = {"organizationId": "trijya", "server": "WD", "path": "/b/a.pdf", "fileName": "a.pdf", "chunkIndex": 0,
                     "text": "OLD", "textHash": "stale", "page": 3, **REGISTRY}
    ni.upsert("WD", "/b/a.pdf", ["NEW text here", "second"], [VEC, VEC])
    p0, p1 = [p for batch in q.puts for p in batch]
    for k, v in REGISTRY.items():
        assert p0["payload"][k] == v, k
    assert p0["payload"]["page"] == 3
    assert p0["payload"]["text"] == "NEW text here"
    assert p0["payload"]["textHash"] == ni.text_hash("NEW text here") != "stale"
    assert "docId" not in p1["payload"]


def test_sparse_failure_writes_nothing(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(HYBRID))

    def boom(texts, avgdl):
        raise urllib.error.URLError("rag-core 502")
    env.mp.setattr(ni, "sparse_documents", boom)
    with pytest.raises(ni.SparseWriteFailed):
        ni.upsert("WD", "/b/a.pdf", ["one", "two"], [VEC, VEC])
    assert q.puts == []
    assert any("sparse" in m.lower() and "nothing written" in m for m in env.logs)


def test_sparse_failure_on_a_later_batch_writes_nothing_from_earlier_ones(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(HYBRID))
    calls = []

    def flaky(texts, avgdl):
        calls.append(len(texts))
        if len(calls) == 2:
            raise TimeoutError("slow")
        return [{"indices": [1], "values": [1.0]} for _ in texts]
    env.mp.setattr(ni, "sparse_documents", flaky)
    n = 300
    with pytest.raises(ni.SparseWriteFailed):
        ni.upsert("WD", "/b/a.pdf", [f"t{i}" for i in range(n)], [VEC] * n)
    assert len(calls) == 2 and q.puts == []


@pytest.mark.parametrize("bad", [[], [{"indices": [], "values": []}, {"indices": [1], "values": [1.0]}]])
def test_sparse_wrong_length_or_empty_vector_writes_nothing(env, bad):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(HYBRID))
    env.mp.setattr(ni, "sparse_documents", lambda texts, avgdl: bad)
    with pytest.raises(ni.SparseWriteFailed):
        ni.upsert("WD", "/b/a.pdf", ["one", "two"], [VEC, VEC])
    assert q.puts == []


def test_sparse_path_unreadable_existing_payloads_writes_nothing(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(HYBRID))
    orig = q.__call__

    def failing(method, path, body=None):
        if method == "POST" and path.endswith("/points"):
            raise urllib.error.URLError("down")
        return orig(method, path, body)
    env.use(failing)
    with pytest.raises(ni.SparseWriteFailed):
        ni.upsert("WD", "/b/a.pdf", ["one"], [VEC])
    assert q.puts == []


def test_sparse_path_batches_of_256(env):
    env.mp.setattr(ni, "WRITE_SPARSE", True)
    env.mp.setattr(ni, "SPARSE_AVGDL", "90")
    q = env.use(Q(HYBRID))
    n = 600
    ni.upsert("WD", "/b/a.pdf", [f"t{i}" for i in range(n)], [VEC] * n)
    assert [len(b) for b in q.puts] == [256, 256, 88]

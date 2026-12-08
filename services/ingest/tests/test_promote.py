import json

import pytest

from forge_ingest import promote, store
from forge_ingest.config import Settings


def test_js_regex_and_matcher():
    case = {"top": 2, "expect": [{"file": {"source": "Compiled", "flags": ""}, "row": {"source": ">150 to 300 3 1\\.5", "flags": "i"}}]}
    hit = {"payload": {"fileName": "MDDA Compiled.pdf", "rowText": ">150 to 300 3 1.5 0 0", "text": "x"}}
    miss = {"payload": {"fileName": "Other.pdf", "rowText": ">150 to 300 3 1.5 0 0", "text": "x"}}
    assert promote._passes(case, [miss, hit])
    assert not promote._passes(case, [miss, miss, hit])  # only the first `top` count
    assert promote._rx({"source": "(?<year>\\d{4})", "flags": ""}).search("in 2016").group("year") == "2016"
    dash = {"top": 1, "expect": [{"file": None, "row": {"source": "1000 - 3000", "flags": ""}}]}
    assert promote._passes(dash, [{"payload": {"fileName": "a", "text": "1000 – 3000"}}])


class FakeQ(store.Qdrant):
    def __init__(self, collections, aliases=None):
        self.collections, self._aliases, self.calls = collections, dict(aliases or {}), []

    def call(self, method, path, body=None, timeout=300):
        self.calls.append((method, path, body))
        if path == "/collections":
            return {"result": {"collections": [{"name": c} for c in self.collections]}}
        if path == "/aliases":
            return {"result": {"aliases": [{"alias_name": a, "collection_name": c} for a, c in self._aliases.items()]}}
        if path == "/collections/aliases":
            for act in body["actions"]:
                if "delete_alias" in act:
                    self._aliases.pop(act["delete_alias"]["alias_name"], None)
                if "create_alias" in act:
                    self._aliases[act["create_alias"]["alias_name"]] = act["create_alias"]["collection_name"]
            return {"result": True}
        raise AssertionError(path)


def test_promote_needs_pass_and_rollback_restores(tmp_path, monkeypatch):
    monkeypatch.setenv("FORGE_INGEST_WORK", str(tmp_path))
    s = Settings()
    cand, old = "bylaws__e5__struct__20261208", "bylaws__e5__struct__20261101"
    q = FakeQ([cand, old, "trijya_bylaws_e5"], {"bylaws_live": old})
    monkeypatch.setattr(promote.store, "Qdrant", lambda *a, **k: q)
    gate = tmp_path / "gate.json"
    gate.write_text(json.dumps({"collection": cand, "verdict": "BLOCK"}))
    with pytest.raises(store.RefusedWrite):
        promote.promote(s, cand, "bylaws_live", str(gate), snapshot=False)
    gate.write_text(json.dumps({"collection": cand, "verdict": "PASS"}))
    with pytest.raises(store.RefusedWrite):
        promote.promote(s, cand, "trijya_bylaws_e5", str(gate), snapshot=False)  # a collection name
    assert promote.promote(s, cand, "bylaws_live", str(gate), snapshot=False) == 0
    assert q._aliases["bylaws_live"] == cand
    promote.rollback(s, "bylaws_live")
    assert q._aliases["bylaws_live"] == old
    promote.rollback(s, "bylaws_live")  # twice is still the previous target, no ping-pong
    assert q._aliases["bylaws_live"] == old


def test_rollback_of_a_new_alias_removes_it(tmp_path, monkeypatch):
    monkeypatch.setenv("FORGE_INGEST_WORK", str(tmp_path))
    s = Settings()
    cand = "bylaws__e5__struct__20261208"
    q = FakeQ([cand])
    monkeypatch.setattr(promote.store, "Qdrant", lambda *a, **k: q)
    gate = tmp_path / "gate.json"
    gate.write_text(json.dumps({"collection": cand, "verdict": "PASS"}))
    promote.promote(s, cand, "bylaws_selftest", str(gate), snapshot=False)
    promote.rollback(s, "bylaws_selftest")
    assert "bylaws_selftest" not in q._aliases


def test_protected_alias_refused(tmp_path, monkeypatch):
    monkeypatch.setenv("FORGE_INGEST_WORK", str(tmp_path))
    monkeypatch.setenv("FORGE_INGEST_PROTECTED_ALIASES", "prod_bylaws")
    q = FakeQ([])
    with pytest.raises(store.RefusedWrite):
        promote._check_alias(q, "prod_bylaws")


def test_gate_blocks_incomplete_builds_and_uninformative_packs(tmp_path, monkeypatch):
    monkeypatch.setenv("FORGE_INGEST_WORK", str(tmp_path))
    s = Settings()
    coll = "bylaws__e5__struct__20261208"
    (tmp_path / coll).mkdir()
    build = {"expectedPoints": 10, "files": {"done": 2}, "manifestDocuments": 380}
    (tmp_path / coll / "build.json").write_text(json.dumps(build))

    class GateQ(FakeQ):
        def info(self, c):
            return {"status": "green", "config": {"params": {"vectors": {"size": 1024}}}}

        def count(self, c, flt=None):
            return 10

        def call(self, method, path, body=None, timeout=300):
            if path.endswith("/points/scroll"):
                return {"result": {"points": [{"payload": {"text": "t", "path": "/p", "sha256": "x"}}]}}
            return super().call(method, path, body, timeout)

    monkeypatch.setattr(promote.store, "Qdrant", lambda *a, **k: GateQ([coll]))
    monkeypatch.setattr(promote, "_embed_query", lambda s, q: [0.0])
    rates = {coll: 0.0, "base": 0.03}
    monkeypatch.setattr(promote, "golden", lambda s, qd, c, cases, v: {"rate": rates[c], "passed": 0, "scored": 64, "failed_ids": []})
    cases = tmp_path / "cases.json"
    cases.write_text(json.dumps([{"id": "a", "q": "x", "top": 1, "none": False, "review": False, "expect": [{"file": None, "row": None}]}]))
    assert promote.gate(s, coll, "base", str(cases), str(tmp_path)) == 2
    g = json.loads((tmp_path / f"gate-{coll}.json").read_text())
    assert g["verdict"] == "BLOCK" and not g["checks"]["build_complete"] and not g["checks"]["golden_pack_informative"]

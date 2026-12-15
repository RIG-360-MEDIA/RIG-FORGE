"""The struct pipeline's payloads come from the one TS projection (plan P2
ST2.04.01, AR2-06) when FORGE_INGEST_PROJECTION=1; off (default) they are
built as before. The bridge refuses a reply that breaks the invariant."""
import hashlib
import json
import subprocess

import pytest

from forge_ingest import pipeline, projection
from forge_ingest.chunk import Chunk

META = {"server": "WD", "path": "/By_Laws/UK/UK 2016.pdf", "id": "doc-1", "jurisdictionState": "Uttarakhand", "status": "notified"}


def chunks():
    return [
        Chunk(0, "text", "Setback 3.0 m", "[UK]", 3, 3, ["Chapter 3"]),
        Chunk(1, "table_row", "Plot: 501-1000; Coverage: 70%", "", 13, 13, [], table_id="t1", row_index=0, row_text="501-1000 70%"),
    ]


def test_text_hash_matches_the_ts_projection():
    # Same vector as tests/unit/projection.test.ts.
    assert projection.normalise_text("  Setback  3.0\tm\n") == "Setback 3.0 m"
    assert projection.text_hash("  Setback  3.0\tm\n") == "8cfcb28ad41d7caaa72f2abe4db0e308ec1b0b9ab2631ca79d9cc2862bd2f765"
    assert projection.text_hash("क़") == projection.text_hash("क़")


def test_language_and_script_per_unit():
    assert projection.lang_of("Setback 3.0 m") == ("en", "Latn")
    assert projection.lang_of("भवन की ऊँचाई 15 मीटर") == ("hi", "Deva")
    assert projection.lang_of("भवन building height ऊँचाई limit") == ("mixed", "mixed")
    assert projection.lang_of("12.5 | 70%") == ("und", "Zyyy")


def test_off_by_default_payloads_unchanged(monkeypatch):
    monkeypatch.delenv("FORGE_INGEST_PROJECTION", raising=False)
    called = []
    monkeypatch.setattr(projection, "project", lambda *a, **k: called.append(1))
    out = pipeline.payloads(META, chunks(), "sha", "coll", "trijya")
    assert not called
    assert out[0]["docId"] == "doc-1" and "textHash" not in out[0]


def _fake_runner(reply):
    seen = {}

    def run(cmd, input, capture_output, text, cwd, timeout, check):
        seen["cmd"], seen["request"], seen["cwd"] = cmd, json.loads(input), cwd
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(reply), stderr="")
    return run, seen


def test_on_calls_the_ts_projection_with_units(monkeypatch):
    monkeypatch.setenv("FORGE_INGEST_PROJECTION", "1")
    monkeypatch.setenv("FORGE_INGEST_APP_DIR", "/opt/forge")
    reply = {"payloads": [{"docId": "doc-1", "status": "notified", "lang": "en", "textHash": "h0", "chunkIndex": 0},
                          {"docId": "doc-1", "status": "notified", "lang": "en", "textHash": "h1", "chunkIndex": 1}]}
    run, seen = _fake_runner(reply)
    monkeypatch.setattr(projection, "_run", run)
    out = pipeline.payloads(META, chunks(), "sha", "coll", "trijya")
    assert out == reply["payloads"]
    assert seen["cwd"] == "/opt/forge"
    assert seen["cmd"][-1].endswith("scripts/registry-project.ts")
    req = seen["request"]
    assert req["docId"] == "doc-1" and req["server"] == "WD" and req["build"]["sha256"] == "sha"
    assert [u["kind"] for u in req["units"]] == ["text", "table_row"]
    assert req["units"][1]["parentId"] == "t1" and req["units"][1]["rowText"] == "501-1000 70%"
    assert req["units"][0]["lang"] == "en"


@pytest.mark.parametrize("bad", [
    {"payloads": []},                                                                     # wrong count
    {"payloads": [{"docId": "", "status": "x", "lang": "en", "textHash": "h"}] * 2},       # no docId
    {"payloads": [{"docId": "d", "status": "x", "lang": "en"}] * 2},                       # no textHash
    {"error": "ProjectionInvariantError: document doc-1 is not in the registry"},
])
def test_bad_reply_aborts(monkeypatch, bad):
    monkeypatch.setenv("FORGE_INGEST_PROJECTION", "1")
    run, _ = _fake_runner(bad)
    monkeypatch.setattr(projection, "_run", run)
    with pytest.raises(projection.ProjectionError):
        pipeline.payloads(META, chunks(), "sha", "coll", "trijya")


def test_missing_doc_id_aborts_before_calling(monkeypatch):
    monkeypatch.setenv("FORGE_INGEST_PROJECTION", "1")
    monkeypatch.setattr(projection, "_run", lambda *a, **k: pytest.fail("must not call"))
    with pytest.raises(projection.ProjectionError):
        pipeline.payloads({**META, "id": None}, chunks(), "sha", "coll", "trijya")


def test_contract_file_is_shared():
    with open(projection.CONTRACT, encoding="utf-8") as f:
        c = json.load(f)
    assert c["required"] == ["docId", "status", "lang", "textHash"]
    assert hashlib.sha256(json.dumps(c["keys"]).encode()).hexdigest()  # readable, a list

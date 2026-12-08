"""Promotion of a versioned collection behind an alias (plan S3.2, gap E8).

  gate     structural checks + golden queries on the candidate and on the
           current collection; PASS only when the build is complete and the
           candidate's pass rate is within 5 points of the current one or better
  promote  swap the alias to the candidate in one atomic Qdrant call, only
           with a PASS gate file for that collection; snapshot of the previous
           target first; every swap logged in work/aliases.jsonl
  rollback put the alias back where it pointed before the last swap (one
           command); an alias that did not exist before is removed

Production reads collections by name (trijya_bylaws_e5), not by alias, so an
alias made here serves nothing until the app is pointed at it: that is the
owner's decision. Alias names equal to a collection name, and names in
FORGE_INGEST_PROTECTED_ALIASES, are refused.
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.request

from . import store
from .pipeline import log

MAX_DROP = 0.05
MAX_FAILED_FILES = 0.05
MIN_BASELINE = float(os.environ.get("FORGE_INGEST_GATE_MIN_BASELINE", "0.5"))


def _protected() -> set:
    return {a.strip() for a in os.environ.get("FORGE_INGEST_PROTECTED_ALIASES", "").split(",") if a.strip()}


def _embed_query(s, q: str) -> list:
    body = json.dumps({"model": s.embed_model, "texts": ["query: " + q]}).encode()
    req = urllib.request.Request(s.connector_url + "/embed", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())["vectors"][0]


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[–—−]", "-", s or ""))


def _rx(d):
    if not d:
        return None
    flags = re.I if "i" in d.get("flags", "") else 0
    return re.compile(re.sub(r"\(\?<(?=[A-Za-z])", "(?P<", d["source"]), flags)


def _passes(case: dict, hits: list) -> bool:
    for h in hits[: case["top"]]:
        p = h.get("payload") or {}
        name = p.get("fileName") or p.get("path", "")
        texts = [_norm(p.get("rowText") or ""), _norm(p.get("text") or "")]
        for e in case["expect"]:
            f, r = _rx(e.get("file")), _rx(e.get("row"))
            if f and not f.search(name):
                continue
            if r and not any(r.search(t) for t in texts if t):
                continue
            return True
    return False


def golden(s, qd, collection: str, cases: list, vectors: dict) -> dict:
    scored = [c for c in cases if not c["none"] and not c["review"] and c["expect"]]
    passed, fails = 0, []
    for c in scored:
        res = qd.call("POST", f"/collections/{collection}/points/search",
                      {"vector": vectors[c["id"]], "limit": max(5, c["top"]), "with_payload": True})["result"]
        if _passes(c, res):
            passed += 1
        else:
            fails.append(c["id"])
    return {"collection": collection, "scored": len(scored), "passed": passed,
            "rate": round(passed / max(1, len(scored)), 4), "failed_ids": fails}


def gate(s, collection: str, baseline: str, cases_file: str, out_dir: str) -> int:
    store.check_versioned(collection)
    qd = store.Qdrant(s.qdrant_url, s.qdrant_key_file)
    work = os.path.join(s.work_dir, collection)
    build = json.load(open(os.path.join(work, "build.json")))
    info = qd.info(collection)
    checks = {}
    vec = info["config"]["params"]["vectors"]
    checks["dims"] = vec.get("size") == s.embed_dim
    checks["status_green"] = info.get("status") == "green"
    points = qd.count(collection)
    checks["points_match_build"] = points == build["expectedPoints"] and points > 0
    files = build.get("files", {})
    total = sum(files.values()) or 1
    checks["failed_files_under_5pct"] = files.get("failed", 0) / total <= MAX_FAILED_FILES
    # every manifest document accounted for (written, skipped as an ID
    # document, or a duplicate of one written); unknown = not complete
    settled = sum(files.get(k, 0) for k in ("done", "skipped", "duplicate"))
    want = build.get("manifestDocuments")
    checks["build_complete"] = bool(want) and settled + files.get("failed", 0) >= want
    sample = qd.call("POST", f"/collections/{collection}/points/scroll", {"limit": 200, "with_payload": True})["result"]["points"]
    checks["payload_complete"] = all((p["payload"].get("text") and p["payload"].get("path") and p["payload"].get("sha256")) for p in sample)
    cases = json.load(open(cases_file, encoding="utf-8"))
    vectors = {c["id"]: _embed_query(s, c["q"]) for c in cases if not c["none"] and not c["review"] and c["expect"]}
    cand = golden(s, qd, collection, cases, vectors)
    base = golden(s, qd, baseline, cases, vectors)
    checks["golden_within_5_points"] = cand["rate"] >= base["rate"] - MAX_DROP
    # A pack the current index itself fails cannot tell a good build from a
    # bad one (the Oct 2026 pack names a file no longer in the corpus): no PASS
    # on it. The G1 gold set (architects) replaces it.
    checks["golden_pack_informative"] = base["rate"] >= MIN_BASELINE
    verdict = "PASS" if all(checks.values()) else "BLOCK"
    result = {"collection": collection, "baseline": baseline, "verdict": verdict, "checks": checks, "points": points,
              "build": build, "golden": {"candidate": cand, "baseline": base}, "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
              "note": "golden = scripts/bylaws-eval cases, dense retrieval only, same embedder and vectors for both"}
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f"gate-{collection}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=1, ensure_ascii=False)
    log(f"gate {collection}: {verdict} {checks} candidate {cand['passed']}/{cand['scored']} baseline {base['passed']}/{base['scored']} -> {path}")
    return 0 if verdict == "PASS" else 2


def _history_file(s) -> str:
    os.makedirs(s.work_dir, exist_ok=True)
    return os.path.join(s.work_dir, "aliases.jsonl")


def _record(s, entry: dict):
    with open(_history_file(s), "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")


def _check_alias(qd, alias: str):
    collections = {c["name"] for c in qd.call("GET", "/collections")["result"]["collections"]}
    if alias in collections:
        raise store.RefusedWrite(f"alias '{alias}' is a collection name")
    if alias in _protected():
        raise store.RefusedWrite(f"alias '{alias}' is protected (FORGE_INGEST_PROTECTED_ALIASES)")
    if not re.fullmatch(r"[a-z][a-z0-9_]{2,60}", alias):
        raise store.RefusedWrite(f"bad alias name '{alias}'")


def promote(s, collection: str, alias: str, gate_file: str, snapshot: bool = True) -> int:
    store.check_versioned(collection)
    g = json.load(open(gate_file, encoding="utf-8"))
    if g.get("collection") != collection or g.get("verdict") != "PASS":
        raise store.RefusedWrite(f"gate file is not a PASS for {collection}")
    qd = store.Qdrant(s.qdrant_url, s.qdrant_key_file)
    _check_alias(qd, alias)
    before = qd.aliases().get(alias)
    snap = None
    if before and snapshot:
        snap = qd.call("POST", f"/collections/{before}/snapshots?wait=true", timeout=3600)["result"]["name"]
    qd.swap_alias(alias, collection)
    after = qd.aliases().get(alias)
    _record(s, {"alias": alias, "from": before, "to": collection, "snapshot": snap, "at": time.time(), "action": "promote"})
    log(f"alias {alias}: {before} -> {after} (snapshot {snap})")
    return 0 if after == collection else 1


def rollback(s, alias: str) -> int:
    qd = store.Qdrant(s.qdrant_url, s.qdrant_key_file)
    _check_alias(qd, alias)
    path = _history_file(s)
    entries = [json.loads(l) for l in open(path, encoding="utf-8")] if os.path.exists(path) else []
    last = next((e for e in reversed(entries) if e["alias"] == alias and e["action"] == "promote"), None)
    if last is None:
        raise RuntimeError(f"no swap of {alias} recorded")
    now = qd.aliases().get(alias)
    if last["from"]:
        qd.swap_alias(alias, last["from"])
    elif now:
        qd.call("POST", "/collections/aliases", {"actions": [{"delete_alias": {"alias_name": alias}}]})
    _record(s, {"alias": alias, "from": now, "to": last["from"], "at": time.time(), "action": "rollback"})
    log(f"alias {alias}: {now} -> {last['from']} (rollback)")
    return 0

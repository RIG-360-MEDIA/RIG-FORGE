"""Versioned hybrid collection builder (plan S1.02, ST1.02.03; architecture K08/K09).

Builds a NEW collection `<name_prefix>_<yyyymmdd>` from the passages of the
source collection (read-only scroll) with:
  - the dense vector copied from the source (no re-embedding; P1 re-reads no
    document) or, when the config names another embedder, from a TEI-style
    endpoint (`dense.endpoint`, POST {"inputs": [...]});
  - a BM25 sparse vector with Qdrant's IDF modifier (rag_core.sparse, the
    Indic-aware tokeniser of textnorm);
  - the ingest payload unchanged, plus every registry field the search reads
    (joined by server and path from a registry export, see
    scripts/ops/export-registry-payloads.ts) and textHash, copyCluster, lang,
    script.
Payload indexes for every filtered or grouped field are created BEFORE the
first upsert. The build fails (nothing written) when a point has no registry
row, unless the owner listed its path as a decided "unregistered" document
(RISK-17); it fails after writing when counts differ or too many sparse
vectors are empty (the new collection is then deleted by the operator: it is
new, nothing reads it).

Never writes to the source, never replaces an existing collection, never
touches an alias: the alias swap is a separate operator step inside a switch
window (alias_actions gives the one atomic request body).
"""
from __future__ import annotations

import hashlib
import re
import time
import unicodedata
from collections import Counter, defaultdict
from typing import Callable, Iterable

from . import sparse
from .textnorm import tokenize

PAGE = 256
# Share of points allowed to have an empty sparse vector (plan ST1.01.01: < 1%).
MAX_EMPTY_SPARSE = 0.01

Call = Callable[..., dict]


class BuildError(Exception):
    """The build refused or failed; the message says why."""


def text_hash(text: str) -> str:
    """SHA-256 of the NFKC-normalised, whitespace-collapsed, case-folded text.
    lib/rag/v2/group.ts computes the same for points built before this field."""
    t = unicodedata.normalize("NFKC", text or "")
    t = re.sub(r"\s+", " ", t).strip().lower()
    return hashlib.sha256(t.encode("utf-8")).hexdigest()


def script_of(text: str) -> str:
    deva = sum(1 for ch in text if "ऀ" <= ch <= "ॿ")
    latn = sum(1 for ch in text if ch.isascii() and ch.isalpha())
    total = deva + latn
    if not total:
        return "none"
    if deva / total >= 0.8:
        return "Deva"
    if latn / total >= 0.8:
        return "Latn"
    return "mixed"


def lang_of(text: str) -> str:
    """lingua-py when installed (plan: lang via lingua), else by script."""
    try:  # pragma: no cover - optional dependency on the box
        from lingua import Language, LanguageDetectorBuilder  # type: ignore

        det = _lingua(LanguageDetectorBuilder, Language)
        got = det.detect_language_of(text)
        if got is not None:
            return {"HINDI": "hi", "ENGLISH": "en"}.get(got.name, got.iso_code_639_1.name.lower())
    except ImportError:
        pass
    s = script_of(text)
    return "hi" if s == "Deva" else "en" if s == "Latn" else "mixed" if s == "mixed" else "und"


_DETECTOR = None


def _lingua(builder, language):  # pragma: no cover
    global _DETECTOR
    if _DETECTOR is None:
        _DETECTOR = builder.from_languages(language.HINDI, language.ENGLISH).build()
    return _DETECTOR


def lang_detector_name() -> str:
    try:  # pragma: no cover
        import lingua  # type: ignore  # noqa: F401

        return "lingua-py"
    except ImportError:
        return "script-heuristic"


def target_name(config: dict, date: str) -> str:
    prefix = config["name_prefix"]
    if prefix == config["source_collection"] or not date:
        raise BuildError("refused: the target must be a new dated collection, never the source")
    return f"{prefix}_{date}"


def build_payload(src: dict, reg: dict | None, *, unregistered_id: str | None = None) -> dict:
    """The ingest payload as it is + registry fields + derived fields."""
    out = dict(src)
    if reg is not None:
        for k, v in reg.items():
            out[k] = v
    elif unregistered_id:
        out["docId"] = unregistered_id
        out["registryReview"] = "unregistered"
    out["jurisdictionStateVerified"] = bool(out.get("jurisdictionStateVerified")) and bool(out.get("jurisdictionState"))
    text = out.get("text") or ""
    out["textHash"] = text_hash(text)
    out["lang"] = lang_of(text)
    out["script"] = script_of(text)
    return out


def assign_copy_clusters(points: list[dict]) -> None:
    """copyCluster = the textHash when two or more DOCUMENTS hold the same text."""
    docs: dict[str, set] = defaultdict(set)
    for p in points:
        docs[p["payload"]["textHash"]].add(p["payload"].get("docId"))
    for p in points:
        h = p["payload"]["textHash"]
        p["payload"]["copyCluster"] = h if len(docs[h]) > 1 else None


def unregistered_doc_id(path: str) -> str:
    return "unregistered:" + hashlib.sha256(path.encode("utf-8")).hexdigest()[:16]


def alias_actions(alias: str, collection: str, previous: str | None = None) -> dict:
    """Body for POST /collections/aliases: one atomic swap (or first creation)."""
    actions = [{"delete_alias": {"alias_name": alias}}] if previous else []
    actions.append({"create_alias": {"collection_name": collection, "alias_name": alias}})
    return {"actions": actions}


def _scroll(call: Call, collection: str, with_vector: bool) -> Iterable[list[dict]]:
    offset = None
    while True:
        body = {"limit": PAGE, "with_payload": True, "with_vector": with_vector}
        if offset is not None:
            body["offset"] = offset
        res = call("POST", f"/collections/{collection}/points/scroll", body)["result"]
        yield res["points"]
        offset = res.get("next_page_offset")
        if offset is None:
            return


def _count(call: Call, collection: str) -> int:
    return call("POST", f"/collections/{collection}/points/count", {"exact": True})["result"]["count"]


def _source_vector(point: dict, name: str):
    v = point.get("vector")
    if isinstance(v, dict):
        return v.get(name)
    return v


def _join(points: list[dict], registry: dict, unregistered_ok: set) -> tuple[list[dict], list[str], int]:
    """Registry row per point by (server, path); returns built points, missing paths, stamped count."""
    built, missing, stamped = [], [], 0
    for p in points:
        src = p.get("payload") or {}
        key = (src.get("server"), src.get("path"))
        reg = registry.get(key)
        if reg is None and src.get("path") in unregistered_ok:
            payload = build_payload(src, None, unregistered_id=unregistered_doc_id(src["path"]))
            stamped += 1
        elif reg is None:
            missing.append(src.get("path") or f"<point {p.get('id')}>")
            continue
        else:
            payload = build_payload(src, reg)
        built.append({"id": p["id"], "payload": payload, "source_vector": p.get("vector")})
    return built, missing, stamped


def build(config: dict, date: str, call: Call, registry: dict, *, unregistered_ok: set | None = None,
          embed: Callable[[list[str]], list[list[float]]] | None = None, log: Callable[[str], None] = print) -> dict:
    """Build the collection; returns the build manifest. `registry` maps
    (server, path) -> registry payload (with jurisdictionStateVerified)."""
    source = config["source_collection"]
    target = target_name(config, date)
    if call("GET", f"/collections/{target}/exists")["result"]["exists"]:
        raise BuildError(f"refused: {target} exists; builds never replace a collection")
    dense_cfg, sparse_cfg = config["dense"], config["sparse"]
    if not dense_cfg.get("reuse_source_vector", True) and embed is None:
        raise BuildError("refused: the config asks for a new embedder but no embedding endpoint was given")
    info = call("GET", f"/collections/{source}")["result"]
    src_vectors = info["config"]["params"]["vectors"]
    src_count = _count(call, source)
    t0 = time.time()

    # Pass 1 (read-only): registry join and BM25 average length. Nothing is
    # written until every point has a document id.
    points: list[dict] = []
    for page in _scroll(call, source, with_vector=True):
        points.extend(page)
    built, missing, stamped = _join(points, registry, unregistered_ok or set())
    if missing:
        uniq = sorted(set(missing))
        raise BuildError(f"{len(uniq)} document(s) have no registry row; add rows or record an owner decision: " + "; ".join(uniq[:50]))
    src_name = dense_cfg.get("source_name", "")
    src_size = src_vectors.get(src_name, {}).get("size") if src_name else src_vectors.get("size")
    for b in built:
        if not b["payload"].get("docId") or not b["payload"].get("textHash"):
            raise BuildError(f"point {b['id']} lacks docId or textHash")
        if embed is None:  # reused source vector: present and of the source size, checked before anything is written
            v = _source_vector({"vector": b["source_vector"]}, src_name)
            if not isinstance(v, list) or len(v) != src_size:
                raise BuildError(f"point {b['id']}: source dense vector missing or not {src_size}-dim")
    assign_copy_clusters(built)
    lengths = [len(tokenize(b["payload"].get("text") or "")) for b in built]
    avgdl = sum(lengths) / max(len(lengths), 1)

    # Create, then indexes, then points (ST1.02.03: indexes before upsert).
    size = dense_cfg.get("size") or src_vectors.get("size")
    call("PUT", f"/collections/{target}", {
        "vectors": {dense_cfg.get("name", ""): {"size": size, "distance": dense_cfg.get("distance", "Cosine")}}
        if dense_cfg.get("name") else {"size": size, "distance": dense_cfg.get("distance", "Cosine")},
        "sparse_vectors": {sparse_cfg["name"]: {"modifier": sparse_cfg.get("modifier", "idf")}},
    })
    for field, schema in config["payload_indexes"].items():
        call("PUT", f"/collections/{target}/index?wait=true", {"field_name": field, "field_schema": schema})

    empty, done = 0, 0
    for i in range(0, len(built), PAGE):
        batch = built[i:i + PAGE]
        dense = embed([b["payload"].get("text") or "" for b in batch]) if embed else [_source_vector({"vector": b["source_vector"]}, src_name) for b in batch]
        out = []
        for b, dv in zip(batch, dense):
            sv = sparse.document_vector(b["payload"].get("text") or "", avgdl)
            if not sv["indices"]:
                empty += 1
            out.append({"id": b["id"], "payload": b["payload"],
                        "vector": {dense_cfg.get("name", ""): dv, sparse_cfg["name"]: sv}})
        _upsert(call, target, out)
        done += len(out)
        if done % (PAGE * 40) < PAGE:
            log(f"upsert {done}/{len(built)}")

    tgt_count = _count(call, target)
    fill = Counter()
    for b in built:
        for k, v in b["payload"].items():
            if v not in (None, "", [], False):
                fill[k] += 1
    manifest = {
        "source": source, "target": target, "source_count": src_count, "target_count": tgt_count,
        "avgdl": round(avgdl, 3), "sparse_scheme": sparse.SCHEME, "sparse_empty": empty,
        "dense": {"reused_source_vector": embed is None, "size": size, "model": dense_cfg.get("model")},
        "lang_detector": lang_detector_name(), "unregistered_stamped": stamped,
        "payload_indexes": sorted(config["payload_indexes"]), "field_fill": dict(sorted(fill.items())),
        "built_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "seconds": int(time.time() - t0),
    }
    if tgt_count != src_count:
        raise BuildError(f"count mismatch: source {src_count}, target {tgt_count} (manifest: {manifest})")
    if built and empty / len(built) >= MAX_EMPTY_SPARSE:
        raise BuildError(f"{empty} of {len(built)} points have an empty sparse vector (limit {MAX_EMPTY_SPARSE:.0%})")
    return manifest


def _upsert(call: Call, target: str, points: list[dict], tries: int = 3) -> None:
    for attempt in range(1, tries + 1):
        try:
            call("PUT", f"/collections/{target}/points?wait=true", {"points": points}, timeout=300)
            return
        except SystemExit:
            if attempt == tries:
                raise
            time.sleep(2 * attempt)

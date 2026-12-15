"""Bridge to the one projection (plan P2 ST2.04.01, AR2-06; RC-S3, MC-25).

With FORGE_INGEST_PROJECTION=1 the pipeline does not build payloads itself:
it sends a document's units to scripts/registry-project.ts (the TS
projection, lib/registry/projection.ts, reading the registry) and upserts
what comes back. Off (the default) the pipeline builds payloads as before.

A reply that breaks the invariant (wrong count, a point without docId,
status, lang or textHash) raises ProjectionError: the file fails and is
retried, nothing half-stamped is written.

FORGE_INGEST_APP_DIR: the checkout of the app on the box (default ~/forge-app),
where `node --import tsx scripts/registry-project.ts` runs with the app's env.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import unicodedata

CONTRACT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "lib", "registry", "projection-contract.json"))
REQUIRED = ("docId", "status", "lang", "textHash")
SCRIPT = "scripts/registry-project.ts"

# Whitespace listed explicitly, the same class as lib/registry/projection.ts.
_WS_CLASS = "\t\n\x0b\x0c\r " + "".join(map(chr, (0x85, 0xA0, 0x1680))) + chr(0x2000) + "-" + chr(0x200A) \
    + "".join(map(chr, (0x2028, 0x2029, 0x202F, 0x205F, 0x3000))) + chr(0x1C) + "-" + chr(0x1F)
_WS = re.compile("[" + _WS_CLASS + "]+")

_run = subprocess.run


class ProjectionError(RuntimeError):
    pass


def enabled() -> bool:
    return os.environ.get("FORGE_INGEST_PROJECTION", "0").strip() == "1"


def normalise_text(text: str) -> str:
    return _WS.sub(" ", unicodedata.normalize("NFKC", text or "")).strip()


def text_hash(text: str) -> str:
    return hashlib.sha256(normalise_text(text).encode("utf-8")).hexdigest()


def lang_of(text: str) -> tuple:
    """(lang, script) of a unit from its letters: Devanagari vs Latin. A
    stand-in until S2.06.02 brings lingua-py; never empty."""
    deva = sum(1 for ch in text if 0x0900 <= ord(ch) <= 0x097F and unicodedata.category(ch)[0] in "LM")
    latn = sum(1 for ch in text if ch.isascii() and ch.isalpha())
    total = deva + latn
    if total == 0:
        return ("und", "Zyyy")
    if deva / total >= 0.8:
        return ("hi", "Deva")
    if latn / total >= 0.8:
        return ("en", "Latn")
    return ("mixed", "mixed")


def units(chunks: list) -> list:
    """Units for the projection. Struct v2 units (struct_v2.Unit) carry their
    own parentId, lang, script and quality; v1 chunks get them as before."""
    out = []
    for c in chunks:
        v2 = hasattr(c, "parent_id")
        lang, script = (c.lang, c.script) if v2 and c.lang else lang_of(c.text)
        out.append({
            "chunkIndex": c.index, "text": c.text, "kind": c.kind, "page": c.page, "pageEnd": c.page_end,
            "clausePath": list(c.clause_path), "tableId": c.table_id or None,
            "parentId": (c.parent_id or None) if v2 else ((c.table_id or None) if c.kind == "table_row" else None),
            "rowIndex": c.row_index if c.row_index >= 0 else None, "rowText": c.row_text or None,
            "lang": lang, "script": script, "quality": getattr(c, "quality", None),
        })
    return out


def project(meta: dict, chunks: list, sha: str, collection: str, org: str, parser_version: str, chunker: str, now: str) -> list:
    doc_id = meta.get("id")
    if not doc_id:
        raise ProjectionError(f"{meta.get('path')}: no registry docId; the projection needs one")
    request = {
        "organizationId": org, "server": meta["server"], "path": meta["path"], "fileName": meta["path"].rsplit("/", 1)[-1],
        "docId": doc_id, "units": units(chunks),
        "build": {"sha256": sha, "parserVersion": parser_version, "chunker": chunker, "collection": collection, "ingestedAt": now},
    }
    app = os.path.expanduser(os.environ.get("FORGE_INGEST_APP_DIR", "~/forge-app"))
    res = _run(["node", "--import", "tsx", SCRIPT], input=json.dumps(request), capture_output=True, text=True, cwd=app, timeout=600, check=False)
    try:
        reply = json.loads(res.stdout or "{}")
    except ValueError as e:
        raise ProjectionError(f"projection reply is not JSON (exit {res.returncode})") from e
    if reply.get("error") or res.returncode != 0:
        raise ProjectionError(str(reply.get("error") or f"projection exited {res.returncode}")[:300])
    payloads = reply.get("payloads")
    if not isinstance(payloads, list) or len(payloads) != len(chunks):
        raise ProjectionError(f"projection returned {len(payloads) if isinstance(payloads, list) else 'no'} payloads for {len(chunks)} units")
    for p in payloads:
        missing = [k for k in REQUIRED if not p.get(k)]
        if missing:
            raise ProjectionError(f"{doc_id}: payload without {', '.join(missing)}")
    return payloads

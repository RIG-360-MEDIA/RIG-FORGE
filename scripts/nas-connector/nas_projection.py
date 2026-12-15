"""
Plan P6 S6.06 (ST6.06.01-03): the NAS projection: units -> Qdrant points,
with permissions that can never be lost or widened.

Access (fail closed). Every point carries `acl_folders`: the folder keys of
every path it stands for ("<server>|/a", "<server>|/a/b", ... and the same
with "*" for policies that name no server). At query time
lib/nas/acl-filter.ts turns the user's folder policies into the keys the
user may NOT read and filters `must_not acl_folders in denied` (plus
`must_not is_empty acl_folders`). The keys describe WHERE a file is, not who
may read it, so a policy change applies at the next query without a
re-index, and a point without keys is never returned. The projection refuses
to build a point without server, path, docId or (for PDF units) a page.

Copies (ST6.06.02). Exact text-hash clusters merge copies into one point
only when every path has the same active folder policies; otherwise one
point per policy group. `widened` re-checks a cluster set and must return [].

Boosts. A metadata field is copied into the payload only when it is `auto`
or `approved`; a project match only when `approved` by a person (ST6.05.03).
Standard library only. Not wired into the indexer yet (S6.07 build).
"""
import hashlib
import re
import unicodedata
from dataclasses import dataclass

VERSIONED = re.compile(r"^nas__e5__[a-z][a-z0-9]{1,20}__\d{8}[a-z]?$")
PAYLOAD_INDEXES = {
    "organizationId": "keyword", "server": "keyword", "path": "keyword", "docId": "keyword", "doc_type": "keyword",
    "project_id": "keyword", "date_doc": "datetime", "lang": "keyword", "kind": "keyword", "acl_folders": "keyword",
    "textHash": "keyword", "copyCount": "integer", "is_latest_revision": "bool", "parent_id": "keyword",
}
BOOST_FIELDS = ("doc_type", "date_doc", "drawing_no", "revision", "is_latest_revision", "sheet_title", "discipline", "stage")
BOOST_OK = ("auto", "approved")
PAGED_KINDS = ("text", "table", "table_row", "drawing_record")


class ProjectionError(ValueError):
    pass


def _norm_path(path):
    parts = [p for p in (path or "").replace("\\", "/").split("/") if p and p != "."]
    return ["/" + "/".join(parts[:i]).lower() if i else "/" for i in range(len(parts) + 1)]


def folder_keys(server, path):
    """Folder keys of one file: every ancestor (and the file itself), for its
    server and for "*" (policies with no server). Same as folderKeys in
    lib/nas/acl-filter.ts."""
    s = (server or "").lower()
    out = []
    for f in _norm_path(path):
        out.append(f"*|{f}")
        out.append(f"{s}|{f}")
    return out


def _applies(policy, server, path):
    if not policy.get("isActive", True):
        return False
    if policy.get("server") and policy["server"].lower() != (server or "").lower():
        return False
    prefix = _norm_path(policy.get("pathPrefix", "/"))[-1]
    p = _norm_path(path)[-1]
    return prefix == "/" or p == prefix or p.startswith(prefix + "/")


def policy_group(server, path, policies):
    return tuple(sorted(p["id"] for p in policies if _applies(p, server, path)))


def text_hash(text):
    t = " ".join(unicodedata.normalize("NFC", text or "").split())
    return hashlib.sha256(t.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class Cluster:
    text_hash: str
    policy_group: tuple
    paths: tuple  # ((server, path), ...) canonical first

    @property
    def copy_count(self):
        return len(self.paths) - 1


def copy_clusters(units, policies):
    """units: [{server, path, text}] -> clusters by (text hash, policy group)."""
    groups = {}
    for u in units:
        key = (text_hash(u["text"]), policy_group(u["server"], u["path"], policies))
        groups.setdefault(key, []).append((u["server"], u["path"]))
    return [Cluster(h, g, tuple(sorted(set(paths)))) for (h, g), paths in groups.items()]


def widened(clusters, policies):
    """Clusters whose paths do not all share the cluster's policy group (must be [])."""
    return [c for c in clusters if any(policy_group(s, p, policies) != c.policy_group for s, p in c.paths)]


def duplicate_share(units, clusters):
    return (len(units) - len(clusters)) / len(units) if units else 0.0


def cluster_acl_folders(cluster):
    keys = []
    for s, p in cluster.paths:
        for k in folder_keys(s, p):
            if k not in keys:
                keys.append(k)
    return keys


def _boost(fields, name):
    f = fields.get(name)
    if not f or f.get("review_status") not in BOOST_OK:
        return None
    return f.get("value")


def project_unit(unit, meta, fields, cluster=None):
    """One NAS point payload. Raises ProjectionError instead of writing a
    point that could escape the access filter or lose its anchor."""
    server, path, doc_id = meta.get("server"), meta.get("path"), meta.get("docId")
    if not server or not path or not doc_id:
        raise ProjectionError(f"point without server/path/docId: {server!r} {path!r} {doc_id!r}")
    if unit.get("kind") in PAGED_KINDS and path.lower().endswith(".pdf") and not unit.get("page"):
        raise ProjectionError(f"PDF unit without a page anchor: {path}")
    acl = cluster_acl_folders(cluster) if cluster else folder_keys(server, path)
    if not acl:
        raise ProjectionError(f"point without acl_folders: {path}")
    project = fields.get("project_id") or {}
    payload = {
        "organizationId": meta.get("organizationId", "trijya"), "server": server, "path": path,
        "fileName": meta.get("fileName") or re.split(r"[\\/]", path)[-1], "docId": doc_id,
        "text": unit["text"], "textHash": text_hash(unit["text"]), "contextPrefix": unit.get("prefix", ""),
        "kind": unit.get("kind", "text"), "page": unit.get("page"), "pageEnd": unit.get("page_end"),
        "bbox": unit.get("bbox"), "lang": unit.get("lang"), "script": unit.get("script"),
        "quality": unit.get("quality", "ok"), "parent_id": unit.get("parent_id"),
        "project_id": project.get("value") if project.get("review_status") == "approved" else None,
        "acl_folders": acl, "copyCount": cluster.copy_count if cluster else 0,
        "copies": [{"server": s, "path": p} for s, p in (cluster.paths[1:] if cluster else ())][:50],
    }
    for name in BOOST_FIELDS:
        payload[name] = _boost(fields, name)
    return payload


def invariant_violations(payloads):
    """Build-report invariants (docId and ACL coverage 100%)."""
    out = []
    for i, p in enumerate(payloads):
        if not p.get("docId"):
            out.append((i, "no docId"))
        elif not p.get("acl_folders"):
            out.append((i, "no acl_folders"))
    return out


def collection_config(dim):
    return {"vectors": {"size": dim, "distance": "Cosine"}, "sparse_vectors": {"bm25": {"modifier": "idf"}},
            "on_disk_payload": True}


def create_collection(qdrant, name, dim):
    """Create a versioned NAS collection and every payload index BEFORE any
    upsert. `qdrant(method, path, body)` is the caller's HTTP function.
    Returns the build manifest."""
    if not VERSIONED.match(name or ""):
        raise ProjectionError(f"refusing {name!r}: only versioned nas__e5__<chunker>__<yyyymmdd> collections are built")
    cfg = collection_config(dim)
    qdrant("PUT", f"/collections/{name}", cfg)
    for field, schema in PAYLOAD_INDEXES.items():
        qdrant("PUT", f"/collections/{name}/index?wait=true", {"field_name": field, "field_schema": schema})
    return {"collection": name, "config": cfg, "payload_indexes": dict(PAYLOAD_INDEXES)}

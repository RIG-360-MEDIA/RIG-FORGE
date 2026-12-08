"""Which Qdrant calls the connector's /qdrant pass-through lets through (gap A10).

The pass-through used to forward ANY method on ANY path, so anyone holding the
tunnel token and the Qdrant key could delete a whole collection, drop aliases or
take snapshots from the internet. Forge needs only: check a collection, read
its info, search/scroll/retrieve/count points, upsert and delete points, set
payload fields, and create payload indexes. Everything else is refused here.

Collection names are also restricted: set QDRANT_PROXY_COLLECTIONS to a
comma-separated list (the live and dev collection names). Empty = any name
that looks like a collection (letters, digits, _ and -).

Collection creation (PUT /collections/<c>) is allowed only for names that start
with "dev_" (development copies, gap A15).
"""
import os
import re

_NAME = r"[A-Za-z0-9_\-]{1,128}"

# (method, regex on the path without leading slash)
_RULES = [
    ("GET", rf"^collections$"),
    ("GET", rf"^collections/(?P<c>{_NAME})$"),
    ("GET", rf"^collections/(?P<c>{_NAME})/exists$"),
    ("GET", rf"^(healthz|readyz|livez)$"),
    ("POST", rf"^collections/(?P<c>{_NAME})/points$"),  # retrieve by ids
    ("POST", rf"^collections/(?P<c>{_NAME})/points/(search|query|scroll|count|recommend)$"),
    ("POST", rf"^collections/(?P<c>{_NAME})/points/(search|query)/batch$"),
    ("POST", rf"^collections/(?P<c>{_NAME})/points/delete$"),  # delete points (by id or filter)
    ("PUT", rf"^collections/(?P<c>{_NAME})/points$"),  # upsert
    # set_payload only (registry payload sync): merges fields into points.
    # Overwrite (PUT .../payload), delete-keys and clear stay refused.
    ("POST", rf"^collections/(?P<c>{_NAME})/points/payload$"),
    ("PUT", rf"^collections/(?P<c>{_NAME})/index$"),  # payload index
    ("PUT", rf"^collections/(?P<c>dev_{_NAME})$"),  # create a dev collection only
]


def _allowed_collections():
    raw = os.environ.get("QDRANT_PROXY_COLLECTIONS", "")
    names = {n.strip() for n in raw.split(",") if n.strip()}
    return names or None


def qdrant_call_allowed(method: str, path: str):
    """Return (allowed, reason). `path` is the part after /qdrant/."""
    p = (path or "").strip("/")
    if ".." in p or "//" in p or "\\" in p:
        return False, "bad path"
    m_up = (method or "").upper()
    allowed_names = _allowed_collections()
    for rule_method, rx in _RULES:
        if rule_method != m_up:
            continue
        m = re.match(rx, p)
        if not m:
            continue
        c = m.groupdict().get("c")
        if c and allowed_names is not None and c not in allowed_names:
            return False, f"collection {c} is not served through this proxy"
        return True, "ok"
    return False, f"{m_up} {p.split('/')[0] if p else '/'}... is not allowed through this proxy"

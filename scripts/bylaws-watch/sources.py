"""Source definitions (sources.json)."""
from __future__ import annotations

import json
import re
import urllib.parse
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Source:
    id: str
    state: str
    authority: str | None
    url: str
    kind: str = "html"  # html | rss
    hosts: tuple[str, ...] = ()
    include: str | None = None  # regex on link words + URL; None = every PDF
    exclude: str | None = None
    link_pattern: str | None = None  # regex: a document link that does not end in .pdf
    delay_s: float = 5.0
    max_new: int = 10
    enabled: bool = True
    notes: str = ""
    # Servers without RFC 5746 secure renegotiation (OpenSSL 3 refuses them): allow legacy renegotiation for this source only.
    tls_legacy: bool = False
    timeout_s: float = 45.0
    # kind "form": a listing that only appears after a form POST (no CAPTCHA:
    # a source behind a CAPTCHA is never automated). See fetch_form.
    form: dict | None = None

    def allowed_host(self, url: str) -> bool:
        host = (urllib.parse.urlsplit(url).hostname or "").lower()
        own = (urllib.parse.urlsplit(self.url).hostname or "").lower()
        return host == own or host in self.hosts


SOURCE_ID = re.compile(r"^[a-z0-9][a-z0-9-]{1,60}$")


def load_sources(path: Path) -> list[Source]:
    data = json.loads(path.read_text(encoding="utf-8"))
    out = []
    for raw in data["sources"]:
        s = Source(
            id=raw["id"], state=raw.get("state", ""), authority=raw.get("authority"), url=raw["url"], kind=raw.get("kind", "html"),
            hosts=tuple(h.lower() for h in raw.get("hosts", [])), include=raw.get("include"), exclude=raw.get("exclude"),
            link_pattern=raw.get("link_pattern"), delay_s=float(raw.get("delay_s", 5)), max_new=int(raw.get("max_new", 10)),
            enabled=bool(raw.get("enabled", True)), notes=raw.get("notes", ""),
            tls_legacy=bool(raw.get("tls_legacy", False)), timeout_s=float(raw.get("timeout_s", 45)),
            form=raw.get("form"),
        )
        if s.kind not in ("html", "rss", "form"):
            raise ValueError(f"{s.id}: unknown kind {s.kind}")
        if s.kind == "form":
            f = s.form or {}
            if not isinstance(f.get("fields"), dict) or urllib.parse.urlsplit(str(f.get("post", ""))).scheme not in ("http", "https"):
                raise ValueError(f"{s.id}: a form source needs form.post (http(s) URL) and form.fields")
            if not s.allowed_host(f["post"]):
                raise ValueError(f"{s.id}: form.post must be on the source's own hosts")
        if not SOURCE_ID.match(s.id):
            raise ValueError(f"bad source id {s.id!r}")
        if urllib.parse.urlsplit(s.url).scheme not in ("http", "https"):
            raise ValueError(f"{s.id}: url must be http(s)")
        for rx in (s.include, s.exclude, s.link_pattern):
            if rx:
                re.compile(rx)
        out.append(s)
    ids = [s.id for s in out]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate source ids")
    return out

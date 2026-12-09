#!/usr/bin/env python3
"""Bylaws source watcher (RIG Forge). Runs daily on TRIJYA-3.

Keeps the bylaws library current as governments issue new bye-laws, G.O.s and
amendments: it checks each official source in sources.json, finds new or
changed PDFs (by URL and by sha256), downloads them into a QUARANTINE folder
(never the NAS, never search), reads their first pages with forge-ingest (OCR,
Kruti Dev conversion) and sends them to Forge, which files each one as a
"proposed" row in the registry review screen. Nothing is used for answers
until a person approves it there.

    watcher.py check   [--source ID] [--dry]   check sources, queue new files
    watcher.py queue   --source ID --url URL   queue one file by hand (a document from before the baseline)
    watcher.py promote [--dry]                 copy approved files from quarantine to the NAS (connector /upload)
    watcher.py monitor [--dry] [--test-alert]  alert: a state's check overdue, a source broken, the watcher not running
    watcher.py status                          print the local status

Rules (each from an established practice; see README.md):
  - robots.txt is obeyed for every URL (RFC 9309); a disallowed URL is never fetched.
  - One request per host at a time, at least `delay_s` (default 5 s) apart; an
    identifying User-Agent with a contact address; timeouts and size caps.
  - First check of a source = baseline: every link is recorded, nothing is
    queued (changedetection.io / urlwatch behaviour). Later checks queue only
    links not seen before, plus files whose bytes changed.
  - Changed files: a rolling re-check of the oldest-checked known links with a
    conditional GET (If-None-Match / If-Modified-Since, RFC 9110); a 304 costs
    nothing, a 200 is hashed and compared.
  - Page text is data: only <a href> targets and their words are read, matched
    against fixed patterns and passed on as data. Links are followed only to
    the source's own hosts.
"""
from __future__ import annotations

import argparse
import http.cookiejar
import hashlib
import ipaddress
import json
import os
import re
import socket
import sqlite3
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree

HERE = Path(__file__).resolve().parent
USER_AGENT = "RIG-Forge-bylaws-watch/1.0 (+official-source change check; contact: forge-ops@rig360media.com)"
MAX_LISTING_BYTES = 4 * 1024 * 1024
MAX_PDF_BYTES = 60 * 1024 * 1024
OVERDUE_HOURS = 36  # same as lib/registry/freshness.ts
ROBOTS_UNREACHABLE_DAYS = 30  # RFC 9309 2.3.1.4: robots.txt unreachable this long may be treated as unavailable
BROKEN_AFTER = 2  # same as lib/registry/freshness.ts
RENOTIFY_HOURS = 12


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def log(msg: str) -> None:
    print(f"{iso(now_utc())} {msg}", flush=True)


@dataclass(frozen=True)
class Settings:
    home: Path = field(default_factory=lambda: Path(os.path.expanduser(os.environ.get("FORGE_WATCH_HOME", "~/forge-watch"))))
    sources: Path = field(default_factory=lambda: Path(os.environ.get("FORGE_WATCH_SOURCES", str(HERE / "sources.json"))))
    app_env: Path = field(default_factory=lambda: Path(os.path.expanduser(os.environ.get("FORGE_WATCH_APP_ENV", "~/forge-ops/monitor.env"))))
    telegram_env: Path = field(default_factory=lambda: Path(os.path.expanduser(os.environ.get("FORGE_WATCH_TELEGRAM_ENV", "~/.config/robin-alerts/telegram.env"))))
    connector: str = field(default_factory=lambda: os.environ.get("FORGE_WATCH_CONNECTOR", "http://127.0.0.1:8787").rstrip("/"))
    ingest_python: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_INGEST_PY", "~/forge-ingest/py311/bin/python")))
    ingest_dir: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_INGEST_DIR", "~/forge-ingest/current")))
    extract_pages: int = field(default_factory=lambda: int(os.environ.get("FORGE_WATCH_EXTRACT_PAGES", "4")))
    recheck_per_source: int = field(default_factory=lambda: int(os.environ.get("FORGE_WATCH_RECHECK", "15")))
    allow_private: bool = field(default_factory=lambda: os.environ.get("FORGE_WATCH_ALLOW_PRIVATE") == "1")  # tests only
    # t3 ships status.json to t8 after each check (same path and key as scripts/ops/box_report.py);
    # the monitor on t8 reads it from there (FORGE_WATCH_STATUS_IN).
    ship_host: str = field(default_factory=lambda: os.environ.get("FORGE_WATCH_SHIP_HOST", ""))
    ship_key: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_SHIP_KEY", "~/.ssh/to_trijya8")))
    status_in: str = field(default_factory=lambda: os.path.expanduser(os.environ.get("FORGE_WATCH_STATUS_IN", "")))

    @property
    def db(self) -> Path:
        return self.home / "watch.db"

    @property
    def quarantine(self) -> Path:
        return self.home / "quarantine"

    @property
    def status(self) -> Path:
        return self.home / "status.json"


def read_env(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


# ---------------------------------------------------------------- sources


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


# ---------------------------------------------------------------- http


CA_EXTRA = HERE / "ca-extra.pem"
MAX_CA_BYTES = 64 * 1024


def tls_context(legacy: bool, learned: Path | None = None) -> ssl.SSLContext:
    """Certificate checks on. Extra intermediates (pinned in ca-extra.pem, or
    learned from a server's AIA URL) can only complete a chain to a root the
    system already trusts: partial-chain trust is switched off explicitly
    (Python 3.13 turns it on by default)."""
    ctx = ssl.create_default_context()
    ctx.verify_flags &= ~getattr(ssl, "VERIFY_X509_PARTIAL_CHAIN", 0)
    for extra in (CA_EXTRA, learned):
        if extra and extra.exists() and extra.stat().st_size:
            ctx.load_verify_locations(str(extra))
    if legacy:
        ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
    return ctx


def decode_pem(pem: str) -> dict:
    """A PEM certificate's fields (CPython's own decoder, no extra package)."""
    tmp = Path(os.environ.get("TMPDIR", "/tmp")) / f"forge-watch-{uuid.uuid4().hex}.pem"
    try:
        tmp.write_text(pem)
        return ssl._ssl._test_decode_cert(str(tmp))
    finally:
        tmp.unlink(missing_ok=True)


def pem_issuer_urls(pem: str) -> list[str]:
    """The "CA Issuers" URLs of a PEM certificate."""
    return [u for u in decode_pem(pem).get("caIssuers", ()) if u.startswith(("http://", "https://"))]


def is_self_signed(pem: str) -> bool:
    """A root (subject = issuer). Anything in the verify store is a trust anchor,
    so a root is never learned: only the system's own roots end a chain."""
    d = decode_pem(pem)
    return d.get("subject") == d.get("issuer")


def aia_issuer_urls(host: str, port: int = 443, legacy: bool = False) -> list[str]:
    """The "CA Issuers" URLs (RFC 5280 4.2.2.1) in the server's own certificate, read without verifying it."""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    if legacy:
        ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
    with socket.create_connection((host, port), timeout=30) as raw, ctx.wrap_socket(raw, server_hostname=host) as tls:
        der = tls.getpeercert(binary_form=True)
    tmp = Path(os.environ.get("TMPDIR", "/tmp")) / f"forge-watch-{uuid.uuid4().hex}.pem"
    try:
        tmp.write_text(ssl.DER_cert_to_PEM_cert(der))
        decoded = ssl._ssl._test_decode_cert(str(tmp))  # CPython's own certificate decoder (no extra package)
    finally:
        tmp.unlink(missing_ok=True)
    return [u for u in decoded.get("caIssuers", ()) if u.startswith(("http://", "https://"))]


class Http:
    """Polite fetching: robots.txt, one host at a time with a delay, caps."""

    def __init__(self, settings: Settings, opener=None, sleep=time.sleep, clock=time.monotonic, db: sqlite3.Connection | None = None):
        self.s = settings
        self.db = db  # remembers since when a host's robots.txt is unreachable (RFC 9309 2.3.1.4)
        # Certificate checks stay on. ca-extra.pem adds intermediates that some
        # government servers fail to send (each chains to a root the system
        # already trusts, so trust is not widened); see the file's comments.
        self.fixed_opener = opener
        self.learned = settings.home / "ca-learned.pem"  # intermediates learned from AIA URLs
        self.tried_aia: set[str] = set()
        self.sleep = sleep
        self.clock = clock
        self.last: dict[str, float] = {}
        self.robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self._build()

    def _build(self) -> None:
        o = self.fixed_opener
        if not hasattr(self, "cookies"):
            self.cookies = http.cookiejar.CookieJar()  # one run's session cookies (form sources); never saved
        jar = urllib.request.HTTPCookieProcessor(self.cookies)
        self.opener = o or urllib.request.build_opener(urllib.request.HTTPSHandler(context=tls_context(False, self.learned)), jar)
        self.legacy_opener = o or urllib.request.build_opener(urllib.request.HTTPSHandler(context=tls_context(True, self.learned)), jar)

    def learn_intermediate(self, host: str, legacy: bool) -> bool:
        """A server that does not send its intermediate certificate: fetch it
        from the URL its own certificate names (what browsers do) and keep it.
        Once per host per run."""
        if host in self.tried_aia or self.fixed_opener:
            return False
        self.tried_aia.add(host)
        try:
            urls = aia_issuer_urls(host, legacy=legacy)
        except (OSError, ssl.SSLError, ValueError) as e:
            log(f"  {host}: could not read its certificate for AIA: {type(e).__name__}")
            return False
        added = False
        existing = self.learned.read_text() if self.learned.exists() else ""
        todo, seen = list(urls[:2]), set()
        # Up to 3 levels: an intermediate whose issuer is itself cross-signed by a
        # trusted root (Let's Encrypt YR1 -> ISRG Root YR -> ISRG Root X1).
        for _level in range(3):
            nxt: list[str] = []
            for url in todo:
                if url in seen:
                    continue
                seen.add(url)
                try:
                    with urllib.request.build_opener().open(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=30) as r:
                        data = r.read(MAX_CA_BYTES + 1)
                    if len(data) > MAX_CA_BYTES:
                        continue
                    pem = data.decode("ascii") if data.startswith(b"-----BEGIN") else ssl.DER_cert_to_PEM_cert(data)
                    if is_self_signed(pem):
                        log(f"  {host}: {url} is a root certificate: not learned (only system roots are trusted)")
                        continue
                    if pem.strip() not in existing:
                        self.learned.parent.mkdir(parents=True, exist_ok=True)
                        with self.learned.open("a") as f:
                            f.write(f"# for {host}, from {url} ({iso(now_utc())})\n{pem.strip()}\n")
                        existing += pem.strip()
                        log(f"  {host}: learned an intermediate certificate from {url}")
                    added = True
                    nxt += pem_issuer_urls(pem)[:2]
                except (OSError, ValueError, UnicodeDecodeError) as e:
                    log(f"  {host}: AIA fetch failed: {type(e).__name__}")
            todo = nxt
            if not todo:
                break
        if added:
            self._build()
        return added

    def _safe_host(self, url: str) -> None:
        if self.s.allow_private:
            return
        host = urllib.parse.urlsplit(url).hostname or ""
        try:
            infos = socket.getaddrinfo(host, None)
        except socket.gaierror as e:
            raise urllib.error.URLError(f"DNS: {e}")
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                raise urllib.error.URLError(f"{host} resolves to a private address")

    def _wait(self, host: str, delay: float) -> None:
        last = self.last.get(host)
        if last is not None:
            gap = self.clock() - last
            if gap < delay:
                self.sleep(delay - gap)
        self.last[host] = self.clock()

    def allowed(self, url: str, delay: float, legacy: bool = False) -> bool:
        parts = urllib.parse.urlsplit(url)
        base = f"{parts.scheme}://{parts.netloc}"
        if base not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                status, _h, body = self._get(base + "/robots.txt", delay, max_bytes=512 * 1024, check_robots=False, legacy=legacy)
                if status >= 400:
                    rp = None  # RFC 9309 2.3.1.3: an unavailable robots.txt (4xx) allows everything
                else:
                    rp.parse(body.decode("utf-8", "replace").splitlines())
            except urllib.error.HTTPError as e:
                # 4xx: unavailable, everything allowed (RFC 9309 2.3.1.3). A redirect loop
                # (more than five redirects, urllib gives up with the 3xx) is also
                # "unavailable" (2.3.1.2). 5xx: unreachable, assume disallowed (2.3.1.4).
                rp = None if 300 <= e.code < 500 else f"unreachable: HTTP {e.code}"
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                rp = f"unreachable: {type(e).__name__}: {str(e)[:120]}"
            rp = self._robots_memory(base, rp)
            self.robots[base] = rp  # type: ignore[assignment]
        rp = self.robots[base]
        if rp is None:
            return True
        if isinstance(rp, str):
            raise PermissionError(f"robots.txt of {base} {rp}; treated as disallowing everything (RFC 9309 2.3.1.4)")
        return rp.can_fetch(USER_AGENT, url)  # type: ignore[union-attr]

    def _robots_memory(self, base: str, rp):
        """RFC 9309 2.3.1.4: an unreachable robots.txt means complete disallow;
        unreachable for a reasonably long time (its example: 30 days) it MAY be
        treated as unavailable (allowed). The first failure is remembered;
        any answer clears it."""
        if self.db is None:
            return rp
        now = iso(now_utc())
        if not isinstance(rp, str):
            self.db.execute("DELETE FROM robots_errors WHERE base=?", (base,))
            self.db.commit()
            return rp
        row = self.db.execute("SELECT since FROM robots_errors WHERE base=?", (base,)).fetchone()
        since = row["since"] if row else now
        self.db.execute("INSERT INTO robots_errors(base, since, last, error) VALUES(?,?,?,?) ON CONFLICT(base) DO UPDATE SET last=excluded.last, error=excluded.error",
                        (base, since, now, rp[:200]))
        self.db.commit()
        started = _parse(since)
        if started and now_utc() - started >= timedelta(days=ROBOTS_UNREACHABLE_DAYS):
            log(f"  {base}: robots.txt unreachable since {since[:10]} (over {ROBOTS_UNREACHABLE_DAYS} days): treated as unavailable (RFC 9309 2.3.1.4)")
            return None
        return f"{rp} (since {since[:10]}; allowed after {ROBOTS_UNREACHABLE_DAYS} days unreachable)"

    def _get(self, url: str, delay: float, max_bytes: int, headers: dict | None = None, check_robots: bool = True, timeout: float = 45, legacy: bool = False, data: bytes | None = None):
        if check_robots and not self.allowed(url, delay, legacy):
            raise PermissionError(f"robots.txt disallows {url}")
        self._safe_host(url)
        self._wait(urllib.parse.urlsplit(url).netloc, delay)
        req = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT, "Accept": "*/*", **(headers or {})})
        try:
            return self._open(req, url, max_bytes, timeout, legacy, check_robots)
        except urllib.error.URLError as e:
            host = urllib.parse.urlsplit(url).hostname or ""
            if isinstance(getattr(e, "reason", None), ssl.SSLCertVerificationError) and getattr(e.reason, "verify_code", 0) in (2, 20, 21) and self.learn_intermediate(host, legacy):
                return self._open(req, url, max_bytes, timeout, legacy, check_robots)
            raise

    def _open(self, req, url: str, max_bytes: int, timeout: float, legacy: bool, check_robots: bool):
        try:
            with (self.legacy_opener if legacy else self.opener).open(req, timeout=timeout) as resp:
                final = resp.geturl()
                if final != url and check_robots:
                    self._safe_host(final)
                body = resp.read(max_bytes + 1)
                if len(body) > max_bytes:
                    raise ValueError(f"larger than {max_bytes // (1024 * 1024)} MB")
                return resp.status, dict(resp.headers), body
        except urllib.error.HTTPError as e:
            if e.code == 304:
                return 304, dict(e.headers or {}), b""
            raise

    def get(self, url: str, delay: float, max_bytes: int, headers: dict | None = None, legacy: bool = False, timeout: float = 45):
        return self._get(url, delay, max_bytes, headers, legacy=legacy, timeout=timeout)

    def post(self, url: str, fields: dict, delay: float, max_bytes: int, headers: dict | None = None, legacy: bool = False, timeout: float = 45):
        data = urllib.parse.urlencode(fields).encode("utf-8")
        h = {"Content-Type": "application/x-www-form-urlencoded", **(headers or {})}
        return self._get(url, delay, max_bytes, h, legacy=legacy, timeout=timeout, data=data)


def _ist_now() -> datetime:
    return now_utc() + timedelta(hours=5, minutes=30)


def form_variants(fields: dict, at: datetime | None = None) -> list[dict]:
    """The POSTs for one form source. "{year}" is this year (IST); a field set
    with "{year}" is also sent for last year in January, so a December item is
    not missed at the turn of the year."""
    at = at or _ist_now()
    def fill(year: int) -> dict:
        return {k: str(v).replace("{year}", str(year)) for k, v in fields.items()}
    out = [fill(at.year)]
    if at.month == 1 and any("{year}" in str(v) for v in fields.values()):
        out.append(fill(at.year - 1))
    return out


class _Inputs(HTMLParser):
    """name/id -> value of every <input> (ASP.NET __VIEWSTATE, CSRF tokens). Data only."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.values: dict[str, str] = {}

    def handle_starttag(self, tag, attrs):
        if tag == "input":
            a = dict(attrs)
            for key in (a.get("name"), a.get("id")):
                if key:
                    self.values[key] = a.get("value") or ""


def fetch_form(http: Http, source: Source) -> bytes:
    """GET the source's page (session cookies, hidden fields to copy), then
    POST its form once per variant; the result pages are joined for link
    extraction. form = {"post": url, "fields": {...}, "copy": {"param": "input name or id"}, "headers": {...}}."""
    f = source.form or {}
    _st, _h, page = http.get(source.url, source.delay_s, MAX_LISTING_BYTES, legacy=source.tls_legacy, timeout=source.timeout_s)
    inputs = _Inputs()
    inputs.feed(page.decode("utf-8", "replace"))
    copied = {param: inputs.values.get(name, "") for param, name in (f.get("copy") or {}).items()}
    bodies = []
    for fields in form_variants(f["fields"]):
        _st, _h, body = http.post(f["post"], {**fields, **copied}, source.delay_s, MAX_LISTING_BYTES,
                                  headers=f.get("headers"), legacy=source.tls_legacy, timeout=source.timeout_s)
        bodies.append(body)
    return b"\n".join(bodies)


# ---------------------------------------------------------------- links


GENERIC_TOKENS = {"view", "download", "click", "here", "pdf", "open", "read", "more", "details", "detail", "file", "of", "size",
                  "kb", "mb", "gb", "link", "देखें", "डाउनलोड", "फ़ाइल", "फाइल", "पीडीएफ"}


def generic_words(words: str) -> bool:
    """Link words that say nothing about the document ("View", "Download (2 MB)", "pdf of 171 KB file")."""
    tokens = [t for t in re.split(r"[\s()\[\]{},.:;!?'\"/|\\_-]+", words.lower()) if t and not re.fullmatch(r"[\d.]+(?:kb|mb|gb)?", t)]
    return all(t in GENERIC_TOKENS for t in tokens)
ROW_TAGS = {"tr", "li", "p", "div", "article", "dd", "dt"}


class _Links(HTMLParser):
    """<a href> targets and their words. Listings often say only "View" or
    "Download" in the link; then the words of its row (table row, list item)
    before the link name the document. Everything is kept as data."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._title = ""
        self._words: list[str] = []
        self._row: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag in ROW_TAGS and self._href is None:
            self._row = []
        if tag == "a":
            a = dict(attrs)
            self._href = a.get("href")
            self._title = a.get("title") or ""
            self._words = []

    def handle_data(self, data):
        if self._href is not None:
            self._words.append(data)
        else:
            self._row.append(data)
            if sum(len(x) for x in self._row) > 600:
                self._row = self._row[-20:]

    def handle_endtag(self, tag):
        if tag == "a" and self._href is not None:
            words = " ".join(" ".join(self._words).split())
            if self._title and self._title not in words:
                words = f"{words} {self._title}".strip()
            if generic_words(words):
                context = " ".join(" ".join(self._row).split())[-250:]
                words = f"{context} {words}".strip()
            self.links.append((self._href, words[:300]))
            self._href = None


@dataclass(frozen=True)
class Link:
    url: str
    words: str


def _clean_url(base: str, href: str) -> str | None:
    href = (href or "").strip()
    if not href or href.startswith(("#", "mailto:", "javascript:", "tel:")):
        return None
    url = urllib.parse.urljoin(base, href)
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https"):
        return None
    # Spaces in hrefs are common on government sites; quote the path, keep the query.
    path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/%:@!$&'()*+,;=-._~")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc.lower(), path, parts.query, ""))


def is_document(url: str, source: Source) -> bool:
    path = urllib.parse.urlsplit(url).path.lower()
    if path.endswith(".pdf"):
        return True
    return bool(source.link_pattern and re.search(source.link_pattern, url, re.I))


def extract_links(body: bytes, base_url: str, source: Source, stats: dict | None = None) -> list[Link]:
    """Document links on a listing page, deduplicated, own hosts only, filtered.
    stats["raw"]: document links before the word filters (the page's health: 0 after
    links were seen before means the page changed, not that nothing relevant was posted)."""
    if source.kind == "rss":
        pairs = _rss_links(body)
    else:
        p = _Links()
        p.feed(body.decode("utf-8", "replace"))
        p.close()
        pairs = p.links
    out: dict[str, Link] = {}
    raw: set[str] = set()
    for href, words in pairs:
        url = _clean_url(base_url, href)
        if not url or not source.allowed_host(url) or not is_document(url, source):
            continue
        raw.add(url)
        hay = f"{words} {urllib.parse.unquote(url)}"
        if source.include and not re.search(source.include, hay, re.I):
            continue
        if source.exclude and re.search(source.exclude, hay, re.I):
            continue
        if url not in out or len(words) > len(out[url].words):
            out[url] = Link(url, words)
    if stats is not None:
        stats["raw"] = len(raw)
    return list(out.values())


def _rss_links(body: bytes) -> list[tuple[str, str]]:
    root = ElementTree.fromstring(body)
    out = []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag in ("item", "entry"):
            title, link = "", None
            for c in el:
                ct = c.tag.split("}")[-1]
                if ct == "title":
                    title = (c.text or "").strip()
                elif ct == "link":
                    link = (c.text or "").strip() or c.attrib.get("href")
                elif ct == "enclosure" and c.attrib.get("url"):
                    link = c.attrib["url"]
            if link:
                out.append((link, title))
    return out


# ---------------------------------------------------------------- state


SCHEMA = """
CREATE TABLE IF NOT EXISTS seen (
  url TEXT PRIMARY KEY, source TEXT NOT NULL, words TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
  sha256 TEXT, etag TEXT, last_modified TEXT, last_fetch TEXT, baseline INTEGER NOT NULL DEFAULT 0, error TEXT
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, first_check TEXT, last_check TEXT, last_ok TEXT, failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, links INTEGER, max_links INTEGER
);
CREATE TABLE IF NOT EXISTS outbox (
  sha256 TEXT PRIMARY KEY, item TEXT NOT NULL, created TEXT NOT NULL, posted TEXT, result TEXT
);
CREATE TABLE IF NOT EXISTS checks_outbox (id TEXT PRIMARY KEY, report TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alerts (key TEXT PRIMARY KEY, since TEXT NOT NULL, last_sent TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS robots_errors (base TEXT PRIMARY KEY, since TEXT NOT NULL, last TEXT NOT NULL, error TEXT);
"""


def open_db(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(str(path), timeout=30)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


# ---------------------------------------------------------------- files


def safe_name(url: str) -> str:
    name = urllib.parse.unquote(urllib.parse.urlsplit(url).path.rsplit("/", 1)[-1]) or "document.pdf"
    name = re.sub(r"[^\w.\- ()]+", "_", name, flags=re.UNICODE).strip(" ._") or "document"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    return name[:150]


def quarantine_path(settings: Settings, sha: str) -> Path:
    return settings.quarantine / sha[:2] / f"{sha}.pdf"


def store_quarantine(settings: Settings, body: bytes) -> tuple[str, Path]:
    if not body.startswith(b"%PDF"):
        raise ValueError("not a PDF (no %PDF header)")
    sha = hashlib.sha256(body).hexdigest()
    dest = quarantine_path(settings, sha)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        tmp = dest.with_suffix(".part")
        tmp.write_bytes(body)
        os.chmod(tmp, 0o640)
        tmp.replace(dest)
    return sha, dest


def extract_text(settings: Settings, pdf: Path) -> str:
    """First pages as forge-ingest reads them (OCR, Kruti Dev conversion). Empty on failure (the reviewer still sees the file)."""
    try:
        res = subprocess.run(
            [settings.ingest_python, "-m", "forge_ingest", "extract", "--file", str(pdf), "--pages", str(settings.extract_pages)],
            cwd=settings.ingest_dir, capture_output=True, timeout=900, check=False,
        )
        if res.returncode != 0:
            log(f"  extract failed ({res.returncode}): {res.stderr.decode('utf-8', 'replace')[-300:]}")
            return ""
        return json.loads(res.stdout.decode("utf-8"))["text"]
    except (OSError, subprocess.TimeoutExpired, ValueError, KeyError) as e:
        log(f"  extract failed: {type(e).__name__}: {str(e)[:200]}")
        return ""


# ---------------------------------------------------------------- check


@dataclass
class CheckResult:
    source: Source
    ok: bool
    error: str | None
    links: int | None
    items: list[dict]
    download_failures: list[str] = field(default_factory=list)


def _item(source: Source, link: Link, sha: str, foundAt: str, text: str, previous: str | None) -> dict:
    return {
        "sourceId": source.id, "state": source.state, "authority": source.authority, "url": link.url, "listingUrl": source.url,
        "anchorText": link.words, "sha256": sha, "fileName": safe_name(link.url), "foundAt": foundAt, "text": text[:20000],
        "previousSha256": previous,
        # The date the listing shows for it (row words or URL): when it was published there. Data, for the reviewer.
        "listedDate": latest_date(f"{link.words} {urllib.parse.unquote(link.url)}"),
    }


def fetch_document(http: Http, settings: Settings, source: Source, url: str, headers: dict | None = None):
    status, h, body = http.get(url, source.delay_s, MAX_PDF_BYTES, headers, legacy=source.tls_legacy, timeout=max(source.timeout_s, 120))
    if status == 304:
        return None, h
    sha, path = store_quarantine(settings, body)
    return (sha, path), h


def check_source(db: sqlite3.Connection, http: Http, settings: Settings, source: Source, dry: bool = False, extract=extract_text) -> CheckResult:
    at = iso(now_utc())
    row = db.execute("SELECT * FROM sources WHERE id=?", (source.id,)).fetchone()
    baseline = row is None or row["last_ok"] is None
    try:
        def listing() -> bytes:
            if source.kind == "form":
                return fetch_form(http, source)
            return http.get(source.url, source.delay_s, MAX_LISTING_BYTES, legacy=source.tls_legacy, timeout=source.timeout_s)[2]

        try:
            body = listing()
        except (TimeoutError, socket.timeout, urllib.error.URLError) as e:
            if isinstance(e, urllib.error.HTTPError):
                raise
            log(f"{source.id}: {type(e).__name__}, one retry")  # slow government servers: one retry, then a failed check
            body = listing()
        stats: dict = {}
        base = (source.form or {}).get("post", source.url) if source.kind == "form" else source.url
        links = extract_links(body, base, source, stats)
    except Exception as e:  # recorded as a failed check, never fatal to the run
        err = f"{type(e).__name__}: {str(e)[:250]}"
        log(f"{source.id}: listing failed: {err}")
        if not dry:
            db.execute(
                "INSERT INTO sources(id, first_check, last_check, failures, last_error) VALUES(?,?,?,1,?) "
                "ON CONFLICT(id) DO UPDATE SET last_check=excluded.last_check, failures=failures+1, last_error=excluded.last_error",
                (source.id, at, at, err),
            )
            db.commit()
        return CheckResult(source, False, err, None, [])

    items: list[dict] = []
    # Known to ANY source: two listings of one department often link the same
    # files (tcpharyana home and What's New), and a URL is recorded once.
    urls = [l.url for l in links]
    known: dict[str, sqlite3.Row] = {}
    for i in range(0, len(urls), 500):
        chunk = urls[i:i + 500]
        for r in db.execute(f"SELECT * FROM seen WHERE url IN ({','.join('?' * len(chunk))})", chunk):
            known[r["url"]] = r
    new_links = [l for l in links if l.url not in known]
    log(f"{source.id}: {stats['raw']} document links, {len(links)} relevant, {len(new_links)} new{' (baseline: recorded, not queued)' if baseline else ''}")
    if not dry:
        for l in links:
            if l.url in known:
                db.execute("UPDATE seen SET last_seen=?, words=? WHERE url=?", (at, l.words, l.url))
            else:
                db.execute(
                    "INSERT OR IGNORE INTO seen(url, source, words, first_seen, last_seen, baseline) VALUES(?,?,?,?,?,?)",
                    (l.url, source.id, l.words, at, at, 1 if baseline else 0),
                )
        db.commit()

    if not baseline and not dry:
        for l in new_links[: source.max_new]:
            items += _take(db, http, settings, source, l, None, at, extract)
        # New links that failed before (robots, 5xx, not a PDF) are tried again on later checks.
        for r in db.execute("SELECT * FROM seen WHERE source=? AND baseline=0 AND sha256 IS NULL AND error IS NOT NULL ORDER BY last_fetch LIMIT ?", (source.id, source.max_new)).fetchall():
            if r["url"] in {l.url for l in links} and r["url"] not in {l.url for l in new_links}:
                items += _take(db, http, settings, source, Link(r["url"], r["words"] or ""), None, at, extract)
        # Rolling re-check of known files for changed bytes (oldest-checked first).
        old = db.execute(
            "SELECT * FROM seen WHERE source=? AND baseline=0 AND sha256 IS NOT NULL ORDER BY COALESCE(last_fetch,'') LIMIT ?",
            (source.id, settings.recheck_per_source),
        ).fetchall()
        for r in old:
            if r["url"] not in {l.url for l in links}:
                continue
            items += _recheck(db, http, settings, source, r, at, extract)

    if not dry:
        db.execute(
            "INSERT INTO sources(id, first_check, last_check, last_ok, failures, last_error, links, max_links) VALUES(?,?,?,?,0,NULL,?,?) "
            "ON CONFLICT(id) DO UPDATE SET last_check=excluded.last_check, last_ok=excluded.last_ok, failures=0, last_error=NULL, "
            "links=excluded.links, max_links=MAX(COALESCE(max_links,0), excluded.links)",
            (source.id, at, at, at, stats["raw"], stats["raw"]),
        )
        db.commit()
    failures = [f"{r['url']}: {r['error']}" for r in db.execute(
        "SELECT url, error FROM seen WHERE source=? AND baseline=0 AND sha256 IS NULL AND error IS NOT NULL", (source.id,))] if not dry else []
    return CheckResult(source, True, None, stats["raw"], items, failures)


def _take(db, http, settings, source, link: Link, previous: str | None, at: str, extract) -> list[dict]:
    try:
        got, h = fetch_document(http, settings, source, link.url)
    except Exception as e:
        err = f"{type(e).__name__}: {str(e)[:200]}"
        log(f"  {link.url}: download failed: {err}")
        db.execute("UPDATE seen SET error=?, last_fetch=? WHERE url=?", (err, at, link.url))
        db.commit()
        return []
    sha, path = got  # type: ignore[misc]
    db.execute(
        "UPDATE seen SET sha256=?, etag=?, last_modified=?, last_fetch=?, error=NULL WHERE url=?",
        (sha, h.get("ETag"), h.get("Last-Modified"), at, link.url),
    )
    db.commit()
    if db.execute("SELECT 1 FROM outbox WHERE sha256=?", (sha,)).fetchone():
        log(f"  {link.url}: same bytes as a file already queued ({sha[:12]})")
        return []
    item = _item(source, link, sha, at, extract(settings, path), previous)
    db.execute("INSERT OR IGNORE INTO outbox(sha256, item, created) VALUES(?,?,?)", (sha, json.dumps(item, ensure_ascii=False), at))
    db.commit()
    log(f"  queued {link.url} ({sha[:12]})")
    return [item]


def _recheck(db, http, settings, source, r: sqlite3.Row, at: str, extract) -> list[dict]:
    headers = {}
    if r["etag"]:
        headers["If-None-Match"] = r["etag"]
    if r["last_modified"]:
        headers["If-Modified-Since"] = r["last_modified"]
    try:
        got, h = fetch_document(http, settings, source, r["url"], headers)
    except Exception as e:
        db.execute("UPDATE seen SET error=?, last_fetch=? WHERE url=?", (f"{type(e).__name__}: {str(e)[:200]}", at, r["url"]))
        db.commit()
        return []
    if got is None or got[0] == r["sha256"]:
        db.execute("UPDATE seen SET last_fetch=? WHERE url=?", (at, r["url"]))
        db.commit()
        return []
    log(f"  {r['url']}: content changed ({r['sha256'][:12]} -> {got[0][:12]})")
    db.execute("UPDATE seen SET sha256=NULL WHERE url=?", (r["url"],))
    return _take(db, http, settings, source, Link(r["url"], r["words"] or ""), r["sha256"], at, extract)


# ---------------------------------------------------------------- app


class App:
    def __init__(self, settings: Settings, opener=None):
        env = read_env(settings.app_env)
        self.url = env.get("APP_URL", "").rstrip("/")
        self.secret = env.get("CRON_SECRET", "")
        self.opener = opener or urllib.request.build_opener()

    @property
    def configured(self) -> bool:
        return bool(self.url and self.secret)

    def call(self, method: str, path: str, body: dict | None = None, timeout: float = 120) -> dict:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            self.url + path, data=data, method=method,
            headers={"x-cron-secret": self.secret, "Content-Type": "application/json", "User-Agent": USER_AGENT},
        )
        with self.opener.open(req, timeout=timeout) as resp:
            return json.loads(resp.read(8 * 1024 * 1024).decode("utf-8"))


def report_of(r: CheckResult, at: str) -> dict:
    return {
        "sourceId": r.source.id, "state": r.source.state, "authority": r.source.authority, "listingUrl": r.source.url,
        "checkedAt": at, "ok": r.ok, "error": r.error, "linkCount": r.links, "newItems": len(r.items),
    }


def with_listed_date(item: dict) -> dict:
    """Items queued before listedDate existed get it from their link words and URL."""
    if "listedDate" not in item:
        item = {**item, "listedDate": latest_date(f"{item.get('anchorText', '')} {urllib.parse.unquote(item.get('url', ''))}")}
    return item


def flush(db: sqlite3.Connection, app: App) -> tuple[int, int]:
    """Send unsent check reports and queued files (50 per call). Kept for the next run when the app does not answer."""
    if not app.configured:
        log("app not configured (FORGE_WATCH_APP_ENV: APP_URL, CRON_SECRET): reports kept for later")
        return 0, 0
    sent_checks = sent_items = 0
    checks = db.execute("SELECT id, report FROM checks_outbox ORDER BY created").fetchall()
    pending = db.execute("SELECT sha256, item FROM outbox WHERE posted IS NULL ORDER BY created").fetchall()
    first = True
    while first or pending:
        batch, pending = pending[:50], pending[50:]
        body = {"checks": [json.loads(c["report"]) for c in checks] if first else [], "items": [with_listed_date(json.loads(b["item"])) for b in batch]}
        res = app.call("POST", "/api/cron/bylaws-watch", body)
        if not res.get("success"):
            raise RuntimeError(f"app refused the report: {str(res.get('error'))[:200]}")
        at = iso(now_utc())
        if first:
            db.executemany("DELETE FROM checks_outbox WHERE id=?", [(c["id"],) for c in checks])
            sent_checks = len(checks)
        for q in res["data"]["queued"]:
            db.execute("UPDATE outbox SET posted=?, result=? WHERE sha256=?", (at, json.dumps(q), q["sha256"]))
        sent_items += len(batch)
        db.commit()
        first = False
    return sent_checks, sent_items


def write_status(settings: Settings, results: list[CheckResult], at: str) -> None:
    prev = {}
    try:
        prev = json.loads(settings.status.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    sources = prev.get("sources", {})
    for r in results:
        s = sources.get(r.source.id, {})
        s.update({"state": r.source.state, "checkedAt": at, "ok": r.ok, "error": r.error, "new": len(r.items),
                  "downloadFailures": len(r.download_failures), "downloadError": (r.download_failures[0][:200] if r.download_failures else None)})
        if r.ok:
            s.update({"okAt": at, "failures": 0, "links": r.links, "maxLinks": max(s.get("maxLinks") or 0, r.links or 0)})
        else:
            s["failures"] = (s.get("failures") or 0) + 1
        sources[r.source.id] = s
    out = {"lastRun": at, "sources": sources}
    tmp = settings.status.with_suffix(".tmp")
    tmp.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    tmp.replace(settings.status)


def ship_status(settings: Settings) -> bool:
    """Copy status.json to the monitor box (t8:~/forge-ops/from-t3/bylaws-watch.json). Best effort."""
    if not settings.ship_host:
        return False
    script = "mkdir -p ~/forge-ops/from-t3 && cat > ~/forge-ops/from-t3/bylaws-watch.json.tmp && mv ~/forge-ops/from-t3/bylaws-watch.json.tmp ~/forge-ops/from-t3/bylaws-watch.json"
    try:
        r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", "-i", settings.ship_key, settings.ship_host, script],
                           input=settings.status.read_bytes(), capture_output=True, timeout=120)
        if r.returncode != 0:
            log(f"status ship failed: {r.stderr.decode('utf-8', 'replace').strip()[:200]}")
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired) as e:
        log(f"status ship failed: {type(e).__name__}")
        return False


def cmd_check(settings: Settings, args, http: Http | None = None, app: App | None = None) -> int:
    sources = [s for s in load_sources(settings.sources) if s.enabled and (not args.source or s.id == args.source)]
    if not sources:
        log("no enabled source matches")
        return 2
    db = open_db(settings.db)
    try:
        return _check_all(settings, args, sources, db, http or Http(settings, db=db), app or App(settings))
    finally:
        db.close()


def _check_all(settings: Settings, args, sources: list[Source], db: sqlite3.Connection, http: Http, app: App) -> int:
    at = iso(now_utc())
    results = []
    for s in sources:
        r = check_source(db, http, settings, s, dry=args.dry)
        results.append(r)
        if not args.dry:
            db.execute("INSERT INTO checks_outbox(id, report, created) VALUES(?,?,?)", (str(uuid.uuid4()), json.dumps(report_of(r, iso(now_utc()))), at))
            db.commit()
    if args.dry:
        return 0
    write_status(settings, results, at)
    ship_status(settings)
    try:
        c, i = flush(db, app)
        log(f"sent {c} check reports and {i} files to Forge")
    except Exception as e:
        log(f"could not reach Forge ({type(e).__name__}: {str(e)[:200]}): kept for the next run")
    return 0


def cmd_queue(settings: Settings, args, http: Http | None = None, app: App | None = None) -> int:
    source = next((s for s in load_sources(settings.sources) if s.id == args.source), None)
    if not source:
        log(f"no source {args.source}")
        return 2
    url = _clean_url(source.url, args.url)
    if not url or not source.allowed_host(url):
        log("the URL is not on this source's own hosts")
        return 2
    db = open_db(settings.db)
    http = http or Http(settings, db=db)
    at = iso(now_utc())
    db.execute("INSERT OR IGNORE INTO seen(url, source, words, first_seen, last_seen) VALUES(?,?,?,?,?)", (url, source.id, args.words or "", at, at))
    db.commit()
    items = _take(db, http, settings, source, Link(url, args.words or ""), None, at, extract_text)
    try:
        flush(db, app or App(settings))
    except Exception as e:
        log(f"could not reach Forge ({type(e).__name__}): kept for the next run")
    print(json.dumps([{k: v for k, v in i.items() if k != "text"} for i in items], ensure_ascii=False, indent=1))
    return 0 if items else 1


# ---------------------------------------------------------------- backlog

_DMY = re.compile(r"(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d{2})(?!\d)")
_YMD = re.compile(r"(?<!\d)(20\d{2})[./-](\d{1,2})[./-](\d{1,2})(?!\d)")
_STAMP = re.compile(r"(?<!\d)(20\d{2})(\d{2})(\d{2})\d{0,12}(?!\d)")  # upload stamps: 202611251251192771
_DDMMYYYY = re.compile(r"(?<!\d)(\d{2})(\d{2})(20\d{2})(?!\d)")  # Amdt_13082026


def latest_date(text: str) -> str | None:
    """The latest plausible date (YYYY-MM-DD) in a link's words and URL, or None."""
    found = []
    for rx, order in ((_DMY, "dmy"), (_YMD, "ymd"), (_STAMP, "ymd"), (_DDMMYYYY, "dmy")):
        for m in rx.finditer(text):
            a, b, c = (int(x) for x in m.groups()[:3])
            y, mo, d = (c, b, a) if order == "dmy" else (a, b, c)
            if 2000 <= y <= 2100 and 1 <= mo <= 12 and 1 <= d <= 31:
                found.append(f"{y:04d}-{mo:02d}-{d:02d}")
    return max(found) if found else None


def backlog_items(db: sqlite3.Connection, since: str, source: str | None = None) -> list[sqlite3.Row]:
    """Baseline links (recorded, never queued) dated on or after `since`: documents
    published before the watcher started that the library may still lack."""
    rows = db.execute(
        "SELECT * FROM seen WHERE baseline=1 AND sha256 IS NULL" + (" AND source=?" if source else "") + " ORDER BY source, url",
        (source,) if source else (),
    ).fetchall()
    out = []
    for r in rows:
        d = latest_date(f"{r['words'] or ''} {urllib.parse.unquote(r['url'])}")
        if d and d >= since:
            out.append(r)
    return out


def cmd_backlog(settings: Settings, args, http: Http | None = None, app: App | None = None) -> int:
    db = open_db(settings.db)
    sources = {s.id: s for s in load_sources(settings.sources)}
    items = backlog_items(db, args.since, args.source)
    for r in items:
        print(f"{r['source']}\t{latest_date((r['words'] or '') + ' ' + urllib.parse.unquote(r['url']))}\t{r['url']}\t{(r['words'] or '')[:120]}")
    if not args.queue:
        log(f"{len(items)} baseline links dated on or after {args.since} (list only; --queue N to queue the first N)")
        return 0
    http = http or Http(settings, db=db)
    at = iso(now_utc())
    queued = 0
    for r in items[: args.queue]:
        src = sources.get(r["source"])
        if not src or not src.enabled:
            continue
        queued += len(_take(db, http, settings, src, Link(r["url"], r["words"] or ""), None, at, extract_text))
    try:
        flush(db, app or App(settings))
    except Exception as e:
        log(f"could not reach Forge ({type(e).__name__}): kept for the next run")
    log(f"queued {queued} of {min(len(items), args.queue)} backlog links")
    return 0


# ---------------------------------------------------------------- promote


def _multipart(field_name: str, filename: str, data: bytes) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    safe = filename.replace('"', "_")
    head = f'--{boundary}\r\nContent-Disposition: form-data; name="{field_name}"; filename="{safe}"\r\nContent-Type: application/pdf\r\n\r\n'.encode("utf-8")
    return head + data + f"\r\n--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"


def cmd_promote(settings: Settings, args, app: App | None = None, opener=None) -> int:
    app = app or App(settings)
    if not app.configured:
        log("app not configured")
        return 2
    opener = opener or urllib.request.build_opener()
    todo = app.call("GET", "/api/cron/bylaws-watch?promote=1")["data"]["promote"]
    log(f"{len(todo)} approved files to copy to the NAS")
    failed = 0
    for t in todo:
        sha, target = t.get("sha256"), t.get("target")
        src = quarantine_path(settings, sha) if sha else None
        if not target or not src or not src.exists():
            log(f"  {t['id']}: {'no NAS folder known for the state' if not target else 'file not in quarantine'}; skipped")
            failed += 1
            continue
        name = safe_name("/" + t["fileName"])
        if args.dry:
            log(f"  would copy {sha[:12]} to {target['server']}:{target['folder']}/{name}")
            continue
        body, ctype = _multipart("file", name, src.read_bytes())
        q = urllib.parse.urlencode({"server": target["server"], "path": target["folder"]})
        req = urllib.request.Request(f"{settings.connector}/upload?{q}", data=body, method="POST", headers={"Content-Type": ctype})
        try:
            with opener.open(req, timeout=300) as resp:
                up = json.loads(resp.read().decode("utf-8"))
            res = app.call("PATCH", "/api/cron/bylaws-watch", {"id": t["id"], "server": up["server"], "path": up["path"]})
            log(f"  {t['id']}: copied to {up['server']}:{up['path']} ({'recorded' if res.get('success') else res.get('error')})")
        except Exception as e:
            log(f"  {t['id']}: copy failed: {type(e).__name__}: {str(e)[:200]}")
            failed += 1
    return 1 if failed else 0


# ---------------------------------------------------------------- monitor


def problems_of(status: dict, checks: list[dict] | None, at: datetime) -> list[tuple[str, str]]:
    """(key, text) for each problem. Same rules as lib/registry/freshness.ts, plus the watcher itself not running."""
    out: list[tuple[str, str]] = []
    last_run = _parse(status.get("lastRun"))
    if not last_run or at - last_run > timedelta(hours=OVERDUE_HOURS):
        out.append(("watcher", f"the watcher has not run since {last_run.strftime('%d %b %H:%M UTC') if last_run else 'ever'}"))
    rows = checks if checks else [
        {"sourceId": k, "state": v.get("state", ""), "lastOkAt": v.get("okAt"), "consecutiveFailures": v.get("failures") or 0,
         "lastError": v.get("error"), "linkCount": v.get("links"), "maxLinkCount": v.get("maxLinks")}
        for k, v in status.get("sources", {}).items()
    ]
    by_state: dict[str, datetime | None] = {}
    for c in rows:
        ok = _parse(c.get("lastOkAt"))
        cur = by_state.get(c["state"])
        by_state[c["state"]] = ok if (cur is None or (ok and ok > cur)) else cur
    for state, ok in sorted(by_state.items()):
        if not ok or at - ok > timedelta(hours=OVERDUE_HOURS):
            out.append((f"overdue:{state}", f"{state or 'National'}: no good check since {ok.strftime('%d %b %H:%M UTC') if ok else 'ever'}"))
    for c in rows:
        fails = c.get("consecutiveFailures") or 0
        if fails >= BROKEN_AFTER:
            out.append((f"broken:{c['sourceId']}", f"source {c['sourceId']} broken: {fails} failed checks in a row ({(c.get('lastError') or '')[:150]})"))
        elif c.get("linkCount") == 0 and (c.get("maxLinkCount") or 0) > 0:
            out.append((f"broken:{c['sourceId']}", f"source {c['sourceId']}: no document links any more (was {c['maxLinkCount']}); the page changed"))
    # New documents found but not downloadable (robots, server errors): from the shipped status.
    for sid, v in status.get("sources", {}).items():
        if (v.get("downloadFailures") or 0) > 0:
            out.append((f"downloads:{sid}", f"source {sid}: {v['downloadFailures']} new document(s) not downloaded ({(v.get('downloadError') or '')[:150]})"))
    return out


def _parse(v) -> datetime | None:
    if not v:
        return None
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None


def decide_alerts(db: sqlite3.Connection, found: list[tuple[str, str]], at: datetime) -> list[str]:
    """New problems, repeats every RENOTIFY_HOURS, recoveries. State in the alerts table."""
    msgs = []
    current = {k: t for k, t in found}
    for r in db.execute("SELECT * FROM alerts").fetchall():
        if r["key"] not in current:
            msgs.append(f"recovered: {r['text']}")
            db.execute("DELETE FROM alerts WHERE key=?", (r["key"],))
    for k, t in current.items():
        r = db.execute("SELECT * FROM alerts WHERE key=?", (k,)).fetchone()
        if not r:
            msgs.append(t)
            db.execute("INSERT INTO alerts(key, since, last_sent, text) VALUES(?,?,?,?)", (k, iso(at), iso(at), t))
        elif (_parse(r["last_sent"]) or at) <= at - timedelta(hours=RENOTIFY_HOURS):
            msgs.append(f"still: {t}")
            db.execute("UPDATE alerts SET last_sent=?, text=? WHERE key=?", (iso(at), t, k))
    db.commit()
    return msgs


def send_telegram(settings: Settings, text: str, opener=None) -> bool:
    env = read_env(settings.telegram_env)
    token, chat = env.get("TELEGRAM_BOT_TOKEN"), env.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        log("telegram not configured (FORGE_WATCH_TELEGRAM_ENV)")
        return False
    data = urllib.parse.urlencode({"chat_id": chat, "text": text[:3900], "disable_web_page_preview": "true"}).encode()
    try:
        with (opener or urllib.request.build_opener()).open(urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage", data=data), timeout=30) as r:
            return r.status == 200
    except Exception as e:
        log(f"telegram failed: {type(e).__name__}")  # never log the URL (it holds the token)
        return False


def cmd_monitor(settings: Settings, args, app: App | None = None) -> int:
    at = now_utc()
    try:
        status = json.loads(Path(settings.status_in or settings.status).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        status = {}
    checks = None
    app = app or App(settings)
    if app.configured:
        try:
            checks = app.call("GET", "/api/cron/bylaws-watch")["data"]["checks"]
        except Exception as e:
            log(f"Forge did not answer ({type(e).__name__}); using the local status")
    found = problems_of(status, checks, at)
    if args.test_alert:
        found = found + [("test", "test alert from the bylaws watcher")]
    db = open_db(settings.db)
    try:
        return _alert(settings, args, db, found, at)
    finally:
        db.close()


def _alert(settings: Settings, args, db: sqlite3.Connection, found: list[tuple[str, str]], at: datetime) -> int:
    msgs = [] if args.dry else decide_alerts(db, found, at)
    for k, t in found:
        log(f"problem: {t}")
    if msgs:
        text = "[RIG Forge] bylaws sources\n" + "\n".join(f"- {m}" for m in msgs)
        log(text)
        if not args.dry:
            send_telegram(settings, text)
    if args.test_alert and not args.dry:
        db.execute("DELETE FROM alerts WHERE key='test'")
        db.commit()
    return 1 if found else 0


def cmd_status(settings: Settings, _args) -> int:
    try:
        print(settings.status.read_text(encoding="utf-8"))
    except OSError:
        print("{}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check")
    c.add_argument("--source")
    c.add_argument("--dry", action="store_true")
    q = sub.add_parser("queue")
    q.add_argument("--source", required=True)
    q.add_argument("--url", required=True)
    q.add_argument("--words", default="")
    b = sub.add_parser("backlog")
    b.add_argument("--since", required=True, help="YYYY-MM-DD")
    b.add_argument("--source")
    b.add_argument("--queue", type=int, default=0)
    p = sub.add_parser("promote")
    p.add_argument("--dry", action="store_true")
    m = sub.add_parser("monitor")
    m.add_argument("--dry", action="store_true")
    m.add_argument("--test-alert", action="store_true")
    sub.add_parser("status")
    args = ap.parse_args(argv)
    s = Settings()
    s.home.mkdir(parents=True, exist_ok=True)
    return {"check": cmd_check, "queue": cmd_queue, "backlog": cmd_backlog, "promote": cmd_promote, "monitor": cmd_monitor, "status": cmd_status}[args.cmd](s, args)


if __name__ == "__main__":
    sys.exit(main())

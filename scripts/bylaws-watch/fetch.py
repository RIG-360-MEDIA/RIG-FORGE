"""HTTP client, TLS handling and form fetching."""
from __future__ import annotations

import http.cookiejar
import ipaddress
import os
import socket
import sqlite3
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import uuid
from datetime import datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from common import HERE, MAX_LISTING_BYTES, ROBOTS_UNREACHABLE_DAYS, Settings, USER_AGENT, _parse, iso, log, now_utc
from sources import Source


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


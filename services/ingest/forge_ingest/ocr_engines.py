"""OCR engine interface, adapters and routing (plan AR3-04, ST3.03.01).

One interface: `read(page_png, *, doc_public=False) -> EngineResult` with
text, words [(text, bbox, conf)] and optional tables. Adapters:
  - tesseract      Tesseract 5 through ocr.py (today's engine, unchanged reading)
  - paddleocr_vl   PaddleOCR-VL served on our own GPU box (OpenAI-style HTTP)
  - qwen3_vl       Qwen3-VL-8B served the same way
  - paid_<name>    a paid OCR API: refused unless D-04 says yes, the page's
                   document is a public bylaw, and the page cap is not reached
  - recorded       replays recorded outputs (contract tests, E1 re-scoring)

Routing: which engine reads which (route, stratum) comes from the E1
decision file (`FORGE_OCR_ROUTING=path/to/e1-decision.json`); without it every
route uses Tesseract, which is today's behaviour. Page images never leave our
network: a VLM endpoint must be loopback, private or tailnet (100.64/10).
"""
from __future__ import annotations

import base64
import hashlib
import io
import ipaddress
import json
import os
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

from . import ocr

CATASTROPHIC_CONF = ocr.CATASTROPHIC_CONF
KNOWN_ENGINES = ("tesseract", "paddleocr_vl", "qwen3_vl")


class EngineUnavailable(RuntimeError):
    """The engine cannot be reached (box down, server not started): the job stops cleanly."""


class EngineOOM(RuntimeError):
    """The engine ran out of GPU memory on this page: retry once smaller, then REVIEW."""


class PageTimeout(RuntimeError):
    """The page took longer than the per-page timeout: the page goes to REVIEW."""


class RefusedPage(RuntimeError):
    """This engine may not read this page (paid API on a non-public page, cap reached, D-04 off)."""


class RefusedEndpoint(ValueError):
    """An engine endpoint outside our own network."""


class HttpError(RuntimeError):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body[:300]}")
        self.status, self.body = status, body


@dataclass(frozen=True)
class Word:
    text: str
    bbox: tuple  # (x0, y0, x1, y1) in page-image pixels
    conf: float


@dataclass(frozen=True)
class EngineResult:
    engine: str
    version: str
    text: str
    words: tuple
    tables: tuple | None
    confidence: float | None  # mean word confidence 0-100; None when the engine gives none (VLMs)
    seconds: float

    @property
    def catastrophic(self) -> bool:
        """Empty, very low confidence, or a repetition loop (R05: VLM and OCR loops)."""
        letters = len("".join(self.text.split()))
        if letters < 5:
            return True
        if self.confidence is not None and self.confidence < CATASTROPHIC_CONF:
            return True
        lines = [ln.strip() for ln in self.text.split("\n") if ln.strip()]
        if len(lines) >= 10:
            top = max(lines.count(ln) for ln in set(lines))
            if top / len(lines) >= 0.5:
                return True
        return False


def page_key(page_png: bytes) -> str:
    return hashlib.sha256(page_png).hexdigest()


# ── endpoints stay on our network ───────────────────────────────────────────

_TAILNET = ipaddress.ip_network("100.64.0.0/10")


def validate_private_endpoint(url: str) -> str:
    u = urllib.parse.urlparse(url or "")
    if u.scheme not in ("http", "https") or not u.hostname:
        raise RefusedEndpoint(f"not an http(s) endpoint: {url!r}")
    host = u.hostname
    if host == "localhost":
        return url
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        raise RefusedEndpoint(f"use an IP address on our network, not a name: {host}")
    if ip.is_link_local:  # cloud metadata (169.254.169.254) and similar
        raise RefusedEndpoint(f"link-local address refused: {host}")
    if ip.is_loopback or ip.is_private or ip in _TAILNET:
        return url
    raise RefusedEndpoint(f"page images never leave our network; {host} is public")


# ── adapters ────────────────────────────────────────────────────────────────

def _gray(page_png: bytes):
    from PIL import Image

    with Image.open(io.BytesIO(page_png)) as im:
        return im.convert("L").copy()


class TesseractEngine:
    name = "tesseract"

    def __init__(self, cmd: str, lang: str = "hin+eng"):
        self.cmd, self.lang = cmd, lang
        self.version = self._version()

    def _version(self) -> str:
        try:
            import pytesseract

            pytesseract.pytesseract.tesseract_cmd = self.cmd
            return str(pytesseract.get_tesseract_version())
        except Exception:
            return "unknown"

    def read(self, page_png: bytes, *, doc_public: bool = False) -> EngineResult:
        t0 = time.time()
        res, words = ocr.ocr_image_words(_gray(page_png), self.lang, self.cmd)
        return EngineResult(self.name, self.version, res.text, tuple(Word(w, tuple(b), c) for w, b, c in words),
                            None, res.confidence, round(time.time() - t0, 3))


def _post_json(url: str, body: dict, timeout: float) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raise HttpError(e.code, e.read().decode("utf-8", "replace"))


OCR_PROMPT = ("Read all text on this page exactly as printed, line by line, in reading order. Keep Hindi in "
              "Devanagari and every number exactly as written. Write tables as rows with cells separated by ' | '. "
              "Where text is unreadable write [?]. Do not add, translate or explain anything.")


class VlmHttpEngine:
    """A vision-language OCR model served by our own server (vLLM / llama.cpp,
    OpenAI-compatible /chat/completions), e.g. on TRIJYA-7 at night."""

    def __init__(self, name: str, endpoint: str, model: str, *, version: str = "", timeout: float = 120.0,
                 max_tokens: int = 4096, post=None):
        self.name, self.model = name, model
        self.endpoint = validate_private_endpoint(endpoint).rstrip("/")
        self.version = version or model
        self.timeout, self.max_tokens = timeout, max_tokens
        self._post = post or _post_json

    def read(self, page_png: bytes, *, doc_public: bool = False) -> EngineResult:
        t0 = time.time()
        body = {
            "model": self.model, "temperature": 0, "max_tokens": self.max_tokens,
            "messages": [{"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(page_png).decode()}},
                {"type": "text", "text": OCR_PROMPT},
            ]}],
        }
        try:
            out = self._post(self.endpoint + "/chat/completions", body, self.timeout)
        except HttpError as e:
            if "out of memory" in e.body.lower() or "oom" in e.body.lower():
                raise EngineOOM(str(e))
            if e.status >= 500 or e.status in (404, 408, 429):
                raise EngineUnavailable(str(e))
            raise
        except (OSError, socket.timeout, urllib.error.URLError) as e:
            raise EngineUnavailable(f"{self.name} at {self.endpoint}: {e}")
        try:
            text = out["choices"][0]["message"]["content"] or ""
        except (KeyError, IndexError, TypeError):
            raise RuntimeError(f"{self.name}: unexpected reply shape")
        text, _ = ocr.cap_repeats(text)
        return EngineResult(self.name, self.version, text.strip(), (), None, None, round(time.time() - t0, 3))


class PaidEngine:
    """A paid OCR API arm (plan D-04). Refuses before any byte leaves the box
    unless: D-04 is yes (enabled), the page belongs to a public bylaw
    (registry public=true; NAS pages are never public) and the page cap is
    not reached. No vendor is wired until D-04 names one."""

    def __init__(self, name: str, *, enabled: bool, cap_pages: int, counter_path: str):
        self.name, self.version = name, "unconfigured"
        self.enabled, self.cap_pages, self.counter_path = enabled, cap_pages, counter_path

    def _used(self) -> int:
        try:
            with open(self.counter_path) as f:
                return int((f.read() or "0").strip())
        except FileNotFoundError:
            return 0

    def read(self, page_png: bytes, *, doc_public: bool = False) -> EngineResult:
        if not self.enabled:
            raise RefusedPage(f"{self.name}: paid OCR is off (decision D-04)")
        if not doc_public:
            raise RefusedPage(f"{self.name}: only pages of public bylaw documents may go to a paid API")
        if self._used() >= self.cap_pages:
            raise RefusedPage(f"{self.name}: page cap {self.cap_pages} reached")
        raise RefusedPage(f"{self.name}: no paid vendor is configured (D-04 names it)")


class RecordedEngine:
    """Replays recorded outputs keyed by the page image's SHA-256."""

    def __init__(self, name: str, recordings: dict, version: str = "recorded"):
        self.name, self.version, self.recordings = name, version, recordings

    @classmethod
    def from_jsonl(cls, name: str, path: str, version: str = "recorded") -> "RecordedEngine":
        rec = {}
        with open(path, encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    r = json.loads(line)
                    rec[r["page_sha256"]] = r
        return cls(name, rec, version)

    def read(self, page_png: bytes, *, doc_public: bool = False) -> EngineResult:
        r = self.recordings[page_key(page_png)]  # KeyError: an unrecorded page is an error
        words = tuple(Word(w[0], tuple(float(v) for v in w[1]), float(w[2])) for w in r.get("words", []))
        return EngineResult(self.name, self.version, r.get("text", ""), words, r.get("tables"),
                            r.get("confidence"), float(r.get("seconds", 0.0)))


def build_engine(name: str, **kw):
    """Engine by name. Settings from kw or the environment (FORGE_OCR_<NAME>_URL / _MODEL)."""
    if name == "tesseract":
        return TesseractEngine(kw.get("tesseract_cmd") or os.path.expanduser(
            os.environ.get("FORGE_INGEST_TESSERACT", "~/forge-ingest/current/deploy/tesseract1.sh")),
            kw.get("lang") or os.environ.get("FORGE_INGEST_OCR_LANG", "hin+eng"))
    if name in ("paddleocr_vl", "qwen3_vl"):
        key = name.upper()
        url = kw.get("endpoint") or os.environ.get(f"FORGE_OCR_{key}_URL", "")
        model = kw.get("model") or os.environ.get(f"FORGE_OCR_{key}_MODEL", name)
        if not url:
            raise EngineUnavailable(f"{name}: set FORGE_OCR_{key}_URL")
        return VlmHttpEngine(name, url, model, version=os.environ.get(f"FORGE_OCR_{key}_VERSION", ""))
    if name.startswith("paid_"):
        return PaidEngine(name, enabled=os.environ.get("FORGE_OCR_PAID_ENABLED") == "1",
                          cap_pages=int(os.environ.get("FORGE_OCR_PAID_CAP_PAGES", "0")),
                          counter_path=os.path.expanduser(os.environ.get("FORGE_OCR_PAID_COUNTER", "~/forge-ingest/paid-count.txt")))
    raise ValueError(f"unknown OCR engine {name!r}")


# ── routing (E1 decision) ───────────────────────────────────────────────────

DEFAULT_ROUTING = {"version": "default-tesseract", "routes": {"*": "tesseract"}}


def load_routing(path: str | None) -> dict:
    """The E1 decision: {"version", "routes": {"*": e, "<route>": e, "<route>:<stratum>": e}}."""
    if not path:
        return DEFAULT_ROUTING
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    routes = d.get("routes") or {}
    if "*" not in routes:
        raise ValueError("routing needs a '*' default engine")
    for key, eng in routes.items():
        if eng not in KNOWN_ENGINES and not str(eng).startswith("paid_"):
            raise ValueError(f"routing {key!r}: unknown engine {eng!r}")
    return {"version": d.get("version", os.path.basename(path)), "routes": dict(routes)}


def engine_for(route: str, stratum: str, routing: dict) -> str:
    r = routing["routes"]
    return r.get(f"{route}:{stratum}") or r.get(route) or r["*"]


def read_with_timeout(engine, page_png: bytes, timeout_s: float, **kw) -> EngineResult:
    """Run engine.read in a worker thread; past timeout_s -> PageTimeout (the
    worker is abandoned; Tesseract runs as a child process with its own limit)."""
    box = {}

    def work():
        try:
            box["result"] = engine.read(page_png, **kw)
        except BaseException as e:  # handed to the caller
            box["error"] = e

    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(timeout_s)
    if t.is_alive():
        raise PageTimeout(f"{getattr(engine, 'name', 'engine')}: page took over {timeout_s:.0f} s")
    if "error" in box:
        raise box["error"]
    return box["result"]

#!/usr/bin/env python3
"""RIG Forge probes on the REAL user routes (plan ST7.02.01, AR7-04; RT2-11, RT2-12, RT3-20).

Four independent streams from t8, each on its own cron, each logged in as the
eval account with signed eval headers (plan 03 I-10; S0.08):

  bylaws-search  every 5 min  POST /api/nas/bylaws/search   expected document in the top 5
  nas-search     every 5 min  POST /api/nas/content-search  expected document in the top 5
  bylaws-answer  hourly :00   POST /api/nas/bylaws/answer   (state dropdown value) expected figure;
                              at CHAT_HOURS the same question also runs the chat route
                              /api/assistant/message as a 2-turn clarify dialogue (stream bylaws-chat)
  nas-answer     hourly :30   the NAS answer route from the stream config, expected figure

Each stream rotates its own question list in a seeded order (12 bylaws answer
questions every 12 h, 8 NAS answer questions every 8 h, 4 search questions
every 20 min). One row per slot is appended to ~/forge-ops/probes.csv; a slot
with no row is a failure unless production evidence shows service (RT3-20).
Failure classes: auth, timeout, unreachable, http5xx, http, wrong-doc,
wrong-figure, degraded (sources only / not found), shelf-or-cache (probe
defect: the signed header must bypass both), chat-route.
One cold-start retry within 90 s (Render free tier) before a slot fails.

Config (never printed): ~/forge-ops/monitor.env: APP_URL, EVAL_SESSION_TOKEN
(the eval account's forge-token cookie), EVAL_SIGNING_KEY; ~/forge-ops/probe-streams.json:
questions per stream (see probe-streams.example.json). PROBES_ENABLED=1 in
monitor.env is required: until the eval account (OWN-19) and signed eval
traffic (S0.08) are live the script exits without calling production.

Usage: forge_probes.py --stream NAME [--dry-run] | --availability [--days 14]
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import hmac
import json
import os
import random
import re
import secrets
import socket
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

OPS = Path(os.environ.get("FORGE_OPS_DIR", Path.home() / "forge-ops"))
PROBES_CSV = OPS / "probes.csv"
MONITOR_ENV = OPS / "monitor.env"
STREAMS_FILE = OPS / "probe-streams.json"
CSV_FIELDS = ["slot", "stream", "questionId", "ok", "cls", "http", "latencyMs", "recordedAt", "host", "detail"]
INTERVAL_MIN = {"bylaws-search": 5, "nas-search": 5, "bylaws-answer": 60, "nas-answer": 60, "bylaws-chat": 60}
OFFSET_MIN = {"nas-answer": 30}
CHAT_HOURS_UTC = (1, 7, 13, 19)
TIMEOUT_S = 60
COLD_START_S = 90


# ── rotation and slots ──────────────────────────────────────────────────────

def slot_start(stream: str, at: datetime) -> datetime:
    """The scheduled slot this run belongs to (UTC)."""
    step = INTERVAL_MIN[stream]
    off = OFFSET_MIN.get(stream, 0)
    minutes = int((at - timedelta(minutes=off)).timestamp() // 60)
    return datetime.fromtimestamp((minutes - minutes % step + off) * 60, tz=timezone.utc)


def rotation(stream: str, n: int) -> list[int]:
    order = list(range(n))
    random.Random(f"forge-probes:{stream}").shuffle(order)
    return order


def question_for_slot(stream: str, questions: list[dict], slot: datetime) -> dict:
    idx = int(slot.timestamp() // (INTERVAL_MIN[stream] * 60))
    return questions[rotation(stream, len(questions))[idx % len(questions)]]


def scheduled_slots(stream: str, start: datetime, end: datetime) -> list[datetime]:
    """Every slot whose start is in [start, end)."""
    out, s = [], slot_start(stream, start)
    if s < start:
        s += timedelta(minutes=INTERVAL_MIN[stream])
    while s < end:
        if stream != "bylaws-chat" or s.hour in CHAT_HOURS_UTC:
            out.append(s)
        s += timedelta(minutes=INTERVAL_MIN[stream])
    return out


# ── signing (I-10) ──────────────────────────────────────────────────────────

def eval_headers(key: str, run_id: str, body: bytes, ts: int | None = None, nonce: str | None = None) -> dict[str, str]:
    ts = int(time.time()) if ts is None else ts
    nonce = nonce or secrets.token_hex(16)
    msg = f"{run_id}|{ts}|{hashlib.sha256(body).hexdigest()}|{nonce}".encode()
    sig = hmac.new(key.encode(), msg, hashlib.sha256).hexdigest()
    return {"x-forge-eval-run": run_id, "x-forge-eval-ts": str(ts), "x-forge-eval-nonce": nonce, "x-forge-eval-sig": sig}


# ── checking answers ────────────────────────────────────────────────────────

_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def figures(text: str) -> list[float]:
    t = text.translate(_DIGITS)
    out = [float(m.group(1)) for m in re.finditer(r"(?<![\d.])1\s*:\s*(\d+(?:\.\d+)?)(?![\d.])", t)]
    t = re.sub(r"(?<![\d.])1\s*:\s*\d+(?:\.\d+)?(?![\d.])", " ", t)
    for m in re.finditer(r"(?<![\d.,])(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?(?!\d)", t):
        out.append(float(m.group(1).replace(",", "") + (f".{m.group(2)}" if m.group(2) else "")))
    return out


def figure_present(text: str, value: str) -> bool:
    want = float(value.translate(_DIGITS).replace(",", ""))
    return any(abs(f - want) <= 1e-6 * max(1.0, abs(want)) for f in figures(text))


def parse_ndjson(raw: str) -> dict:
    text, sources, kinds, conv = [], [], [], None
    for line in raw.splitlines():
        try:
            fr = json.loads(line)
        except ValueError:
            continue
        if not isinstance(fr, dict):
            continue
        kinds.append(str(fr.get("type")))
        if fr.get("type") == "text":
            text.append(str(fr.get("delta") or fr.get("text") or ""))
        if fr.get("type") == "sources":
            sources += fr.get("sources") or []
        conv = fr.get("conversationId") or conv
    return {"text": "".join(text), "sources": sources, "kinds": kinds, "conversationId": conv}


def classify_answer(parsed: dict, expect_figure: str) -> tuple[bool, str, str]:
    kinds = parsed["kinds"]
    if any(k in ("shelf", "cached", "shelf-answer") for k in kinds):
        return False, "shelf-or-cache", "served from the answer shelf or a cache: the eval header must bypass both"
    if "error" in kinds:
        return False, "http", "error frame"
    if "notfound" in kinds or not parsed["text"].strip():
        return False, "degraded", "no answer text (sources only or not found)"
    if not figure_present(parsed["text"], expect_figure):
        return False, "wrong-figure", f"expected {expect_figure} not in the answer"
    return True, "ok", ""


def classify_search(body: dict, expect_doc: str, top: int = 5) -> tuple[bool, str, str]:
    data = body.get("data", body) if isinstance(body, dict) else {}
    names = [str(m.get("fileName") or m.get("path") or "") for m in (data.get("matches") or data.get("results") or [])][:top]
    if any(expect_doc.lower() in n.lower() for n in names):
        return True, "ok", ""
    return False, "wrong-doc", f"expected document not in the top {top}"


# ── HTTP ─────────────────────────────────────────────────────────────────────

@dataclass
class Http:
    app_url: str
    session: str
    key: str
    run_id: str
    timeout: float = TIMEOUT_S
    opener: object = field(default=None)

    def post(self, route: str, payload: dict) -> tuple[int, str]:
        body = json.dumps(payload).encode()
        headers = {"content-type": "application/json", "cookie": f"forge-token={self.session}", "user-agent": "forge-probe",
                   **eval_headers(self.key, self.run_id, body)}
        req = urllib.request.Request(self.app_url.rstrip("/") + route, data=body, headers=headers, method="POST")
        open_ = self.opener or urllib.request.urlopen
        try:
            with open_(req, timeout=self.timeout) as r:  # type: ignore[operator]
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, ""
        except (TimeoutError, socket.timeout):
            return -1, ""
        except Exception:  # noqa: BLE001 - network failure is a probe result
            return 0, ""


def http_class(code: int) -> str | None:
    if code == -1:
        return "timeout"
    if code == 0:
        return "unreachable"
    if code in (401, 403):
        return "auth"
    if code >= 500:
        return "http5xx"
    if code != 200:
        return "http"
    return None


def with_cold_start_retry(call, sleep=time.sleep, budget_s: float = COLD_START_S):
    """One retry for a cold start (unreachable / timeout / 5xx), inside the 90 s budget."""
    t0 = time.monotonic()
    code, raw = call()
    if http_class(code) in ("timeout", "unreachable", "http5xx") and time.monotonic() - t0 < budget_s:
        sleep(min(20.0, max(0.0, budget_s - (time.monotonic() - t0)) / 2))
        code, raw = call()
    return code, raw


def run_probe(stream: str, q: dict, http: Http, sleep=time.sleep) -> tuple[bool, str, int, str]:
    route = q.get("route") or {"bylaws-search": "/api/nas/bylaws/search", "nas-search": "/api/nas/content-search",
                               "bylaws-answer": "/api/nas/bylaws/answer", "bylaws-chat": "/api/assistant/message"}.get(stream, "")
    if not route:
        return False, "config", 0, "no route for this stream"
    if stream == "bylaws-chat":
        return run_chat(q, http, sleep)
    payload = {"query": q["question"], **({"state": q["state"]} if q.get("state") else {}), **(q.get("extra") or {})}
    code, raw = with_cold_start_retry(lambda: http.post(route, payload), sleep)
    cls = http_class(code)
    if cls:
        return False, cls, code, ""
    if stream.endswith("search"):
        try:
            ok, c, d = classify_search(json.loads(raw or "{}"), q["expectDoc"])
        except ValueError:
            ok, c, d = False, "http", "search reply not JSON"
        return ok, c, code, d
    ok, c, d = classify_answer(parse_ndjson(raw), q["expectFigure"])
    return ok, c, code, d


def run_chat(q: dict, http: Http, sleep=time.sleep) -> tuple[bool, str, int, str]:
    """Two turns: the question without a slot; the clarifying reply answered from the item's slot values."""
    route = q.get("chatRoute") or "/api/assistant/message"
    code, raw = with_cold_start_retry(lambda: http.post(route, {"content": q["chatTurn1"]}), sleep)
    if http_class(code):
        return False, "chat-route", code, f"turn 1 {http_class(code)}"
    first = parse_ndjson(raw)
    if not first["conversationId"] or "?" not in first["text"]:
        return False, "chat-route", code, "turn 1 did not ask a clarifying question"
    code, raw = http.post(route, {"conversationId": first["conversationId"], "content": q["chatTurn2"]})
    if http_class(code):
        return False, "chat-route", code, f"turn 2 {http_class(code)}"
    ok, c, d = classify_answer(parse_ndjson(raw), q["expectFigure"])
    return ok, ("ok" if ok else f"chat-route:{c}"), code, d


# ── recording and availability ──────────────────────────────────────────────

def record(row: dict, path: Path = PROBES_CSV) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists()
    with path.open("a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
        if new:
            w.writeheader()
        w.writerow({k: row.get(k, "") for k in CSV_FIELDS})


def read_rows(path: Path = PROBES_CSV) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="") as f:
        return list(csv.DictReader(f))


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float, float]:
    if n == 0:
        return 0.0, 0.0, 1.0
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / d
    return p, max(0.0, c - h), min(1.0, c + h)


def availability(rows: list[dict], stream: str, start: datetime, end: datetime, served_exceptions: set[str] | None = None,
                 min_recorded: float = 0.99) -> dict:
    """Successes over SCHEDULED slots (RT3-20); an unrecorded slot fails unless listed as served."""
    slots = scheduled_slots(stream, start, end)
    by_slot: dict[str, bool] = {}
    for r in rows:
        if r.get("stream") == stream:
            by_slot[r["slot"]] = by_slot.get(r["slot"], False) or r.get("ok") == "1"
    keys = [s.isoformat() for s in slots]
    recorded = [k for k in keys if k in by_slot]
    excused = [k for k in keys if k not in by_slot and k in (served_exceptions or set())]
    ok = sum(1 for k in recorded if by_slot[k]) + len(excused)
    p, lo, hi = wilson(ok, len(keys))
    share = len(recorded) / len(keys) if keys else 0.0
    return {"stream": stream, "scheduled": len(keys), "recorded": len(recorded), "recordedShare": share, "ok": ok,
            "unrecordedExcused": len(excused), "availability": p, "low": lo, "high": hi,
            "measured": bool(keys) and share >= min_recorded}


# ── main ─────────────────────────────────────────────────────────────────────

def read_env(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        for line in path.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stream", choices=sorted(INTERVAL_MIN))
    ap.add_argument("--availability", action="store_true")
    ap.add_argument("--days", type=float, default=14)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    now = datetime.now(timezone.utc)
    if a.availability:
        start = now - timedelta(days=a.days)
        rows = read_rows()
        print(json.dumps([availability(rows, s, start, slot_start(s, now)) for s in sorted(INTERVAL_MIN)], indent=1))
        return 0
    if not a.stream:
        ap.error("--stream or --availability")
    env = read_env(MONITOR_ENV)
    if env.get("PROBES_ENABLED") != "1":
        print("probes disabled (PROBES_ENABLED=1 not set in monitor.env): needs the eval account and signed eval traffic")
        return 0
    missing = [k for k in ("APP_URL", "EVAL_SESSION_TOKEN", "EVAL_SIGNING_KEY") if not env.get(k)]
    if missing:
        print(f"probe config missing: {', '.join(missing)} (names only)", file=sys.stderr)
        return 2
    streams = json.loads(STREAMS_FILE.read_text())
    stream = a.stream
    if stream == "bylaws-chat" and now.hour not in CHAT_HOURS_UTC:
        return 0
    questions = streams.get("bylaws-answer" if stream == "bylaws-chat" else stream) or []
    if stream == "bylaws-chat":
        questions = [q for q in questions if q.get("chatTurn1")]
    if not questions:
        print(f"no questions for {stream}", file=sys.stderr)
        return 2
    slot = slot_start(stream, now)
    q = question_for_slot(stream, questions, slot)
    http = Http(env["APP_URL"], env["EVAL_SESSION_TOKEN"], env["EVAL_SIGNING_KEY"], f"probe-{stream}-{slot.strftime('%Y%m%dT%H%M')}")
    if a.dry_run:
        print(json.dumps({"stream": stream, "slot": slot.isoformat(), "questionId": q.get("id")}))
        return 0
    t0 = time.monotonic()
    ok, cls, code, detail = run_probe(stream, q, http)
    record({"slot": slot.isoformat(), "stream": stream, "questionId": q.get("id", ""), "ok": "1" if ok else "0", "cls": cls, "http": code,
            "latencyMs": int((time.monotonic() - t0) * 1000), "recordedAt": datetime.now(timezone.utc).isoformat(),
            "host": socket.gethostname(), "detail": detail[:200]})
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

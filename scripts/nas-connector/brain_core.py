"""Core of the Forge "brain" route (no web framework, so CI tests it with
plain Python; brain_routes.py adapts it to FastAPI).

Forge "brain": the 27B model on TRIJYA-7 for document answers (RC1, RC5).

POST /brain/v1/chat/completions takes an OpenAI-style chat request (what the
app's OpenAI-compatible provider sends) and calls Ollama's native /api/chat on
TRIJYA-7, where Collect's `collect-ollama` serves qwen3.8:27b. The native API is
used because it can switch thinking off and returns token counts.

Shared server rules (the model belongs to Collect; Forge is a guest):
- never send num_ctx: a different value makes Ollama reload the model (about
  8 s), which would stall Collect's own calls. The server default
  (OLLAMA_CONTEXT_LENGTH=12288 on 9 Dec 2026) is BRAIN_NUM_CTX here.
- at most BRAIN_MAX_CONCURRENCY Forge calls at once (the server has 4 slots);
  a call that waits longer than BRAIN_QUEUE_WAIT_S gets 503, so the app falls
  through to its next provider instead of hanging.

No silent truncation (RC5, measured 9 Dec): a prompt longer than the context
is cut to about half the context (6,146 tokens) WITHOUT an error and the model
still answers. So:
- before the call, a prompt whose upper token estimate plus the output budget
  exceeds the context is refused with 413 (estimates by character class,
  measured on bylaws text with this model);
- after the call, an answer whose prompt count shows a cut is refused with 413
  as well: fewer tokens than the lower estimate, or the half-context
  signature for a prompt that was large.
The app treats 413 like any provider failure: it never shows that answer.

Never logs prompt or answer text: counts only.
"""
from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.error
import urllib.request
import uuid


BRAIN_URL = os.environ.get("BRAIN_OLLAMA_URL", "http://100.72.225.89:11540").rstrip("/")
BRAIN_MODEL = os.environ.get("BRAIN_MODEL", "qwen3.8:27b")
NUM_CTX = int(os.environ.get("BRAIN_NUM_CTX", "12288"))
MAX_PREDICT = int(os.environ.get("BRAIN_MAX_PREDICT", "2500"))
MAX_CONCURRENCY = int(os.environ.get("BRAIN_MAX_CONCURRENCY", "2"))
QUEUE_WAIT_S = float(os.environ.get("BRAIN_QUEUE_WAIT_S", "90"))
TIMEOUT_S = float(os.environ.get("BRAIN_TIMEOUT_S", "240"))
MAX_BODY = 1_500_000

# Token estimates from character classes, calibrated on 488 texts measured
# with the served model (9 Dec 2026): 480 bylaws passages plus extreme tables.
# The model splits every ASCII digit into one token and every Devanagari digit
# into two, and spends tokens on gaps between table columns: a table runs at
# about 1.2 characters per token, an all-Devanagari-digit text at 0.5, prose
# at 5. Weights per class (ASCII digit, Devanagari digit, other ASCII symbol,
# whitespace run, extra whitespace in a run, ASCII letter, other character).
# OVER never under-counted a text (worst 0.9998 of the estimate, median 0.64
# on passages); UNDER never over-counted (worst 0.87).
OVER = (1.0, 2.0, 0.8, 1.0, 0.7, 1 / 4.5, 1 / 2.0)
UNDER = (0.9, 1.8, 0.1, 0.2, 0.0, 1 / 8.0, 1 / 3.5)
MESSAGE_OVERHEAD = 8          # role and template tokens per message
CTX_MARGIN = 64

stats = {"served": 0, "refused_context": 0, "truncated": 0, "busy": 0, "failed": 0, "inflight": 0}


def _text_of(content) -> str:
    """OpenAI message content: a string or a list of parts; only text parts."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") in ("text", "input_text"))
    return ""


def to_ollama(body: dict) -> tuple[dict, int]:
    """OpenAI chat request -> (Ollama /api/chat body, output budget).
    Raises ValueError for a request this route does not serve."""
    msgs = body.get("messages")
    if not isinstance(msgs, list) or not msgs:
        raise ValueError("messages required")
    if body.get("tools"):
        raise ValueError("tools are not served by the brain route")
    out = []
    for m in msgs:
        role = m.get("role")
        if role == "developer":
            role = "system"
        if role not in ("system", "user", "assistant"):
            raise ValueError(f"unsupported role {role!r}")
        out.append({"role": role, "content": _text_of(m.get("content"))})
    asked = body.get("max_completion_tokens") or body.get("max_tokens") or MAX_PREDICT
    predict = max(1, min(int(asked), MAX_PREDICT))
    options = {"num_predict": predict, "temperature": float(body.get("temperature", 0.2))}
    for k in ("top_p", "seed"):
        if body.get(k) is not None:
            options[k] = body[k]
    req = {"model": BRAIN_MODEL, "messages": out, "stream": False, "think": False, "options": options}
    fmt = body.get("response_format") or {}
    if fmt.get("type") == "json_schema" and isinstance(fmt.get("json_schema"), dict):
        req["format"] = fmt["json_schema"].get("schema") or "json"
    elif fmt.get("type") == "json_object":
        req["format"] = "json"
    return req, predict


def features(text: str) -> tuple[int, int, int, int, int, int, int]:
    """(ASCII digits, Devanagari digits, other ASCII symbols, whitespace runs,
    extra whitespace characters in runs, ASCII letters, other characters)."""
    ad = dd = p = w = sx = l = o = 0
    prev_ws = False
    for ch in text:
        if ch.isspace():
            if prev_ws:
                sx += 1
            else:
                w += 1
            prev_ws = True
            continue
        prev_ws = False
        c = ord(ch)
        if 48 <= c <= 57:
            ad += 1
        elif 0x966 <= c <= 0x96F:
            dd += 1
        elif c < 128 and ch.isalpha():
            l += 1
        elif c < 128:
            p += 1
        else:
            o += 1
    return ad, dd, p, w, sx, l, o


def _weighted(req: dict, weights: tuple) -> float:
    return sum(sum(wt * n for wt, n in zip(weights, features(m["content"]))) for m in req["messages"])


def prompt_bytes(req: dict) -> int:
    return sum(len(m["content"].encode("utf-8")) for m in req["messages"])


def estimate_over(req: dict) -> int:
    return int(_weighted(req, OVER)) + 1 + MESSAGE_OVERHEAD * len(req["messages"])


def estimate_under(req: dict) -> int:
    return int(_weighted(req, UNDER))


def fits(req: dict, predict: int) -> bool:
    return estimate_over(req) + predict <= NUM_CTX - CTX_MARGIN


def was_cut(req: dict, prompt_tokens: int | None) -> bool:
    """True when the server's prompt count shows the prompt was truncated."""
    if not prompt_tokens:
        return True                     # no count: cannot prove it was whole
    if prompt_tokens < estimate_under(req):
        return True
    half = NUM_CTX // 2
    return abs(prompt_tokens - half) <= 32 and estimate_over(req) > half - 512


def _error(status: int, message: str, kind: str) -> tuple[int, dict, bool]:
    return status, {"error": {"message": message, "type": kind}}, False


def _call(req: dict) -> tuple[int, dict]:
    data = json.dumps(req).encode()
    r = urllib.request.Request(f"{BRAIN_URL}/api/chat", data=data, method="POST", headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=TIMEOUT_S) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as e:
        return e.code, {"error": e.read()[:300].decode("utf-8", "replace")}
    except Exception as e:  # unreachable, timeout
        return 502, {"error": f"brain unreachable: {type(e).__name__}"}


def to_openai(res: dict, created: int, cid: str) -> dict:
    finish = "length" if res.get("done_reason") == "length" else "stop"
    pt, ct = res.get("prompt_eval_count") or 0, res.get("eval_count") or 0
    return {
        "id": cid, "object": "chat.completion", "created": created, "model": BRAIN_MODEL,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": res.get("message", {}).get("content", "")}, "finish_reason": finish}],
        "usage": {"prompt_tokens": pt, "completion_tokens": ct, "total_tokens": pt + ct},
    }


def sse(completion: dict):
    """The finished completion as an OpenAI stream (role+content, then finish+usage)."""
    base = {k: completion[k] for k in ("id", "created", "model")}
    choice = completion["choices"][0]
    first = {**base, "object": "chat.completion.chunk",
             "choices": [{"index": 0, "delta": {"role": "assistant", "content": choice["message"]["content"]}, "finish_reason": None}]}
    last = {**base, "object": "chat.completion.chunk",
            "choices": [{"index": 0, "delta": {}, "finish_reason": choice["finish_reason"]}], "usage": completion["usage"]}
    yield f"data: {json.dumps(first, ensure_ascii=False)}\n\n"
    yield f"data: {json.dumps(last)}\n\n"
    yield "data: [DONE]\n\n"



_slots: asyncio.Semaphore | None = None


def _semaphore() -> asyncio.Semaphore:
    global _slots
    if _slots is None:
        _slots = asyncio.Semaphore(MAX_CONCURRENCY)
    return _slots


async def handle(raw: bytes, call=None, run=None) -> tuple[int, dict, bool]:
    """One chat request -> (HTTP status, JSON payload, stream?). `call` sends the
    Ollama request (tests replace it); `run` runs it off the event loop."""
    call = call or _call
    run = run or (lambda f, *a: asyncio.get_running_loop().run_in_executor(None, f, *a))
    if len(raw) > MAX_BODY:
        return _error(413, "body too large", "invalid_request_error")
    try:
        body = json.loads(raw)
        req, predict = to_ollama(body)
    except (ValueError, TypeError, AttributeError, json.JSONDecodeError) as e:
        return _error(400, str(e)[:200], "invalid_request_error")
    if not fits(req, predict):
        stats["refused_context"] += 1
        return _error(413, f"prompt too long for the brain context ({estimate_over(req)} + {predict} > {NUM_CTX})", "context_length_exceeded")
    slots = _semaphore()
    try:
        await asyncio.wait_for(slots.acquire(), timeout=QUEUE_WAIT_S)
    except asyncio.TimeoutError:
        stats["busy"] += 1
        return _error(503, "brain busy", "server_busy")
    stats["inflight"] += 1
    try:
        status, res = await run(call, req)
    finally:
        stats["inflight"] -= 1
        slots.release()
    if status != 200:
        stats["failed"] += 1
        return _error(502 if status >= 500 or status < 400 else status, str(res.get("error", "brain failed"))[:200], "upstream_error")
    if was_cut(req, res.get("prompt_eval_count")):
        stats["truncated"] += 1
        return _error(413, "the brain truncated the prompt; answer withheld", "context_length_exceeded")
    stats["served"] += 1
    completion = to_openai(res, int(time.time()), f"chatcmpl-{uuid.uuid4().hex[:24]}")
    return 200, completion, bool(body.get("stream"))


def loaded_model() -> tuple[bool, bool]:
    """(server up, our model loaded) from Ollama /api/ps."""
    try:
        with urllib.request.urlopen(f"{BRAIN_URL}/api/ps", timeout=5) as r:
            models = json.loads(r.read()).get("models", [])
        return True, any(m.get("name") == BRAIN_MODEL for m in models)
    except Exception:
        return False, False

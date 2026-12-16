"""rag-core: retrieval helpers for Forge on TRIJYA-3 (plan S2.2-S2.4).

Listens on 127.0.0.1:8790 only. The app reaches it through the NAS
connector's /rag/{path} pass-through (Cloudflare tunnel + Access), like the
Qdrant pass-through. No write endpoints; no index or file access: it scores
and transforms text it is given.

Endpoints (all JSON):
  GET  /v1/health   liveness + what is loaded (never loads a model)
  GET  /v1/version  code version and the sparse scheme
  POST /v1/rerank   {query, passages[]} -> scores in input order
  POST /v1/sparse   {texts[], kind: "query"|"document", avgdl?} -> BM25 sparse vectors
  POST /v1/xlit     {text, k?} -> Devanagari candidates for romanised Hindi
  POST /v1/langid   {text} -> word-level script/language tags
"""
from __future__ import annotations

import logging
import os
import threading
import time
import uuid

from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from . import langid, rerank, sparse, xlit

VERSION = os.environ.get("RAG_CORE_VERSION", "dev")
MAX_TEXT = 20_000
MAX_TEXTS = 256

log = logging.getLogger("rag-core")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
app = FastAPI(title="Forge rag-core", docs_url=None, redoc_url=None, openapi_url=None)
STARTED = time.time()


def _idle_loop():
    while True:
        time.sleep(30)
        try:
            if rerank.unload_if_idle():
                log.info("reranker unloaded from GPU after idle")
        except Exception as e:  # never let the loop die
            log.warning("idle check failed: %s", e)


@app.on_event("startup")
def _start():
    threading.Thread(target=_idle_loop, daemon=True).start()
    xlit.warm_up()
    threading.Thread(target=rerank.warm_up, daemon=True).start()


@app.middleware("http")
async def _trace(request: Request, call_next):
    trace = request.headers.get("x-trace-id") or uuid.uuid4().hex[:12]
    t0 = time.time()
    response = await call_next(request)
    log.info("trace=%s %s %s %s %dms", trace, request.method, request.url.path, response.status_code,
             int((time.time() - t0) * 1000))
    response.headers["x-trace-id"] = trace
    return response


def _text(body: dict, key: str) -> str:
    v = body.get(key)
    if not isinstance(v, str) or not v.strip():
        raise HTTPException(400, f"{key} must be a non-empty string")
    if len(v) > MAX_TEXT:
        raise HTTPException(400, f"{key} longer than {MAX_TEXT} characters")
    return v


@app.get("/v1/health")
def health():
    return {"ok": True, "uptime_s": int(time.time() - STARTED), "version": VERSION, "reranker": rerank.status(),
            "xlit": {"engine": xlit.engine_name(), "error": xlit._engine["error"], "restarts": xlit._engine["restarts"]}}


@app.get("/v1/version")
def version():
    return {"version": VERSION, "sparse_scheme": sparse.SCHEME, "reranker": rerank.MODEL_NAME}


@app.post("/v1/rerank")
async def do_rerank(body: dict):
    query = _text(body, "query")
    passages = body.get("passages")
    if not isinstance(passages, list) or any(not isinstance(p, str) or len(p) > MAX_TEXT for p in passages):
        raise HTTPException(400, f"passages must be a list of strings up to {MAX_TEXT} characters")
    require_gpu = body.get("require_gpu", False)
    if not isinstance(require_gpu, bool):
        raise HTTPException(400, "require_gpu must be a boolean")
    try:
        return await run_in_threadpool(rerank.rerank, query, passages, require_gpu)
    except rerank.GpuUnavailable as e:
        # Fast refusal: the app falls back at once instead of waiting for a CPU run.
        raise HTTPException(503, f"gpu_unavailable: {str(e)[:160]}")
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        log.exception("rerank failed")
        raise HTTPException(503, f"rerank failed: {type(e).__name__}")


@app.post("/v1/sparse")
def do_sparse(body: dict):
    texts = body.get("texts")
    kind = body.get("kind", "query")
    if not isinstance(texts, list) or not texts or len(texts) > MAX_TEXTS:
        raise HTTPException(400, f"texts must be a list of 1-{MAX_TEXTS} strings")
    if any(not isinstance(t, str) or len(t) > MAX_TEXT for t in texts):
        raise HTTPException(400, "texts must be strings")
    if kind == "query":
        vectors = [sparse.query_vector(t) for t in texts]
    elif kind == "document":
        avgdl = body.get("avgdl")
        if not isinstance(avgdl, (int, float)) or avgdl <= 0:
            raise HTTPException(400, "avgdl (average passage length in tokens) is required for documents")
        vectors = [sparse.document_vector(t, float(avgdl)) for t in texts]
    else:
        raise HTTPException(400, "kind must be query or document")
    return {"scheme": sparse.SCHEME, "vectors": vectors}


@app.post("/v1/xlit")
async def do_xlit(body: dict):
    text = _text(body, "text")
    k = body.get("k", 3)
    if not isinstance(k, int):
        raise HTTPException(400, "k must be an integer")
    return await run_in_threadpool(xlit.candidates, text, k)


@app.post("/v1/langid")
def do_langid(body: dict):
    return langid.tag(_text(body, "text"))

"""FastAPI adapter for the Forge "brain" (the 27B on TRIJYA-7): see brain_core.py."""
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool

import brain_core as core

router = APIRouter()


@router.post("/brain/v1/chat/completions")
async def chat(request: Request):
    status, payload, stream = await core.handle(await request.body(), run=run_in_threadpool)
    if status == 200 and stream:
        return StreamingResponse(core.sse(payload), media_type="text/event-stream")
    return JSONResponse(payload, status_code=status)


@router.get("/brain/health")
async def health():
    up, loaded = await run_in_threadpool(core.loaded_model)
    return {"ok": up, "model": core.BRAIN_MODEL, "loaded": loaded, "numCtx": core.NUM_CTX,
            "maxConcurrency": core.MAX_CONCURRENCY, **core.stats}


@router.get("/brain/v1/models")
async def models():
    return {"object": "list", "data": [{"id": core.BRAIN_MODEL, "object": "model", "owned_by": "collect-ollama"}]}

"""
Pass-through to the new Forge chat service ("the door"), included by connector.py.
Same tunnel + Access check as every other connector route; the door itself checks
a signature made with the key of one firm, so this file knows no keys.

  GET  /door/health
  POST /door/v1/{ask,start,look,page,mark}

FORGE_DOOR_LOCAL_URL is where the door listens. Not set -> 503 and the app keeps
using its present search. Nothing of a question or an answer is logged here.
"""
import json
import os
import urllib.error
import urllib.request

from fastapi import APIRouter, Request
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

router = APIRouter()
ALLOWED = {("GET", "health"), ("POST", "v1/ask"), ("POST", "v1/start"), ("POST", "v1/look"), ("POST", "v1/page"), ("POST", "v1/mark")}
SIGNED = ("x-forge-firm", "x-forge-time", "x-forge-once", "x-forge-sign")
BIGGEST = 64 * 1024
SECONDS = 90  # the tunnel gives up after about 100


def door_url():
    return os.environ.get("FORGE_DOOR_LOCAL_URL", "").rstrip("/")


def _no(status, words):
    return Response(content=json.dumps({"detail": words}).encode(), status_code=status, media_type="application/json")


@router.api_route("/door/{path:path}", methods=["GET", "POST"])
async def door(path: str, request: Request):
    if (request.method, path) not in ALLOWED or request.url.query:
        return _no(403, "not allowed")
    if not door_url():
        return _no(503, "the door is not set up on this box")
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > BIGGEST:
            return _no(413, "too long")
    headers = {"content-type": "application/json", **{h: request.headers[h] for h in SIGNED if h in request.headers}}

    def call():
        req = urllib.request.Request(f"{door_url()}/{path}", data=body or None, method=request.method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=SECONDS) as r:
                return r.status, r.read(), r.headers.get("content-type", "application/json")
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers.get("content-type", "application/json")
        except Exception as e:
            return 502, json.dumps({"detail": f"door unreachable: {type(e).__name__}"}).encode(), "application/json"

    status, data, kind = await run_in_threadpool(call)
    return Response(content=data, status_code=status, media_type=kind, headers={"Cache-Control": "private, no-store"})

"""A plain page to try the one chat on the server itself, before the app is connected. It asks through the same signed door as the app.

Only for this computer: it has no login, so it listens on 127.0.0.1 and is reached from outside through a tunnel of somebody who may log in there."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from .. import secrets_store
from ..config import Settings
from .app import DOOR_KEY
from .rooms import Plan
from .sign import sign

PAGE = Path(__file__).with_name("try_page.html")


class Said(BaseModel):
    question: str = Field(max_length=4000)
    answer: str = Field(max_length=8000)


class Asked(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    place: str = Field(default="", max_length=120)
    before: list[Said] = Field(default=[], max_length=10)


class Caller:
    """Signs every request with the key of one firm and sends it to the door."""

    def __init__(self, door: str, firm: str, key: str, user: str, client: httpx.Client | None = None) -> None:
        self.firm, self.key, self.user = firm, key, user
        self.client = client or httpx.Client(base_url=door, timeout=60)

    def send(self, path: str, body: dict[str, Any]) -> httpx.Response:
        raw = json.dumps(body, ensure_ascii=False).encode()
        got = self.client.post(path, content=raw, headers={**sign(self.key, self.firm, path, raw), "content-type": "application/json"})
        if got.status_code >= 400:
            raise HTTPException(got.status_code, "the door said no" if got.status_code < 500 else "something is not working right now")
        return got


def create_page(caller: Caller) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    readers = [{"user": caller.user}]

    @app.get("/")
    def page() -> HTMLResponse:
        return HTMLResponse(PAGE.read_text("utf-8"), headers={"Cache-Control": "no-store"})

    @app.post("/ask")
    def ask(asked: Asked) -> dict[str, Any]:
        body: dict[str, Any] = {"readers": readers, "question": asked.question, "before": [turn.model_dump() for turn in asked.before]}
        if asked.place:
            body["place"] = {"name": asked.place}
        return caller.send("/v1/start", body).json()

    @app.get("/look/{ticket}")
    def look(ticket: str) -> dict[str, Any]:
        return caller.send("/v1/look", {"user": caller.user, "ticket": ticket}).json()

    @app.get("/page/{origin}/{piece}/{number}")
    def picture(origin: str, piece: int, number: int) -> Response:
        got = caller.send("/v1/page", {"readers": readers, "origin": origin, "piece": piece, "page": number})
        if not got.headers.get("content-type", "").startswith("image/"):
            raise HTTPException(404, "this file stays on the office drive")
        return Response(got.content, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})

    return app


def main() -> None:
    import uvicorn

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("door", help="address of the door")
    parser.add_argument("plan", type=Path, help="the same file the door reads")
    parser.add_argument("firm")
    parser.add_argument("--user", default="tryout")
    parser.add_argument("--port", type=int, default=55471)
    args = parser.parse_args()
    key = secrets_store.read(Settings.from_env().secrets_dir, Plan.read(args.plan).firms[args.firm].database, DOOR_KEY)
    uvicorn.run(create_page(Caller(args.door, args.firm, key, args.user)), host="127.0.0.1", port=args.port, access_log=False)


if __name__ == "__main__":
    main()

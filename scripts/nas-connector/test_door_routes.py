"""python -m pytest scripts/nas-connector/test_door_routes.py : the forwarding to the door, against a small stand-in."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import door_routes

SEEN = []


class Door(BaseHTTPRequestHandler):
    def _do(self):
        body = self.rfile.read(int(self.headers.get("content-length") or 0))
        SEEN.append((self.command, self.path, {k.lower(): v for k, v in self.headers.items()}, body))
        picture = self.path == "/v1/page"
        self.send_response(401 if self.path == "/v1/mark" else 200)
        self.send_header("content-type", "image/png" if picture else "application/json")
        self.end_headers()
        self.wfile.write(b"\x89PNG" if picture else b'{"ok": true}')

    do_GET = do_POST = _do

    def log_message(self, *_):
        pass


@pytest.fixture
def web(monkeypatch):
    server = HTTPServer(("127.0.0.1", 0), Door)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("FORGE_DOOR_LOCAL_URL", f"http://127.0.0.1:{server.server_port}/")
    SEEN.clear()
    app = FastAPI()
    app.include_router(door_routes.router)
    yield TestClient(app)
    server.shutdown()


def test_a_signed_question_goes_through_unchanged_and_nothing_else_of_the_caller(web):
    raw = json.dumps({"question": "ऊँचाई?"}).encode()
    got = web.post("/door/v1/start", content=raw, headers={"x-forge-sign": "abc", "x-forge-firm": "one", "cookie": "private=1", "authorization": "Bearer x"})
    assert got.status_code == 200 and got.json() == {"ok": True}
    how, path, headers, body = SEEN[0]
    assert (how, path, body) == ("POST", "/v1/start", raw) and headers["x-forge-sign"] == "abc"
    assert "cookie" not in headers and "authorization" not in headers


def test_a_page_picture_and_a_refusal_come_back_as_they_are(web):
    got = web.post("/door/v1/page", content=b"{}")
    assert got.headers["content-type"] == "image/png" and got.content == b"\x89PNG" and "no-store" in got.headers["cache-control"]
    assert web.post("/door/v1/mark", content=b"{}").status_code == 401


@pytest.mark.parametrize("how,path", [("GET", "/door/v1/start"), ("POST", "/door/v1/other"), ("POST", "/door/v1/../health"), ("GET", "/door/docs"), ("POST", "/door/v1/start?x=1"), ("POST", "/door//v1/start")])
def test_only_the_known_ways_are_open(web, how, path):
    assert web.request(how, path, content=b"{}" if how == "POST" else None).status_code in (403, 404) and not SEEN


def test_too_long_not_set_up_and_not_there(web, monkeypatch):
    assert web.post("/door/v1/start", content=b"x" * 70_000).status_code == 413 and not SEEN
    monkeypatch.setenv("FORGE_DOOR_LOCAL_URL", "http://127.0.0.1:9")
    assert web.post("/door/v1/start", content=b"{}").status_code == 502
    monkeypatch.delenv("FORGE_DOOR_LOCAL_URL")
    assert web.get("/door/health").status_code == 503

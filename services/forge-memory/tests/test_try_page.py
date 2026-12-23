"""The try-out page asks through the signed door, never past it."""

import json
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402
from forge_memory.door.sign import Gate  # noqa: E402
from forge_memory.door.try_page import Caller, create_page  # noqa: E402


def page_with(answers):
    seen, gate = [], Gate(lambda firm: "k" * 40 if firm == "alpha" else None)

    def door(request: httpx.Request) -> httpx.Response:
        assert gate.check(request.headers, request.url.path, request.content) == "alpha"
        seen.append((request.url.path, json.loads(request.content)))
        return answers[request.url.path]

    client = httpx.Client(base_url="http://door", transport=httpx.MockTransport(door))
    return TestClient(create_page(Caller("http://door", "alpha", "k" * 40, "tryout", client))), seen


def test_a_question_goes_through_the_signed_door_and_comes_back():
    page, seen = page_with({"/v1/start": httpx.Response(202, json={"ticket": "t" * 24}), "/v1/look": httpx.Response(200, json={"state": "working", "steps": ["one"]}),
                            "/v1/page": httpx.Response(200, content=b"PNG", headers={"content-type": "image/png"})})
    assert page.post("/ask", json={"question": "front gap?", "place": "North"}).json() == {"ticket": "t" * 24}
    assert page.get(f"/look/{'t' * 24}").json()["steps"] == ["one"]
    assert page.get("/page/law/7/3").content == b"PNG"
    assert [path for path, _ in seen] == ["/v1/start", "/v1/look", "/v1/page"]
    assert seen[0][1]["place"] == {"name": "North"} and seen[0][1]["readers"] == [{"user": "tryout"}] and seen[2][1]["piece"] == 7


def test_what_the_door_refuses_is_refused_and_says_no_more():
    page, _ = page_with({"/v1/start": httpx.Response(500, json={"detail": "secret inside"})})
    got = page.post("/ask", json={"question": "front gap?"})
    assert got.status_code == 500 and "secret" not in got.text


def test_the_page_holds_no_key():
    page, _ = page_with({})
    assert "k" * 40 not in page.get("/").text and "x-forge" not in page.get("/").text


def test_a_file_that_stays_on_the_office_drive_is_not_shown_as_a_picture():
    page, _ = page_with({"/v1/page": httpx.Response(200, json={"file": {"server": "DRIVE1", "path": "/Work/a b.pdf", "page": 1}})})
    got = page.get("/page/office/7/1")
    assert got.status_code == 404 and "a b.pdf" not in got.text

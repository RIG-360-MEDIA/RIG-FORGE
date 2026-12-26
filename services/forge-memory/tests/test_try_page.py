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


def page_with(answers, **more):
    seen, gate = [], Gate(lambda firm: "k" * 40 if firm == "alpha" else None)

    def door(request: httpx.Request) -> httpx.Response:
        assert gate.check(request.headers, request.url.path, request.content) == "alpha"
        seen.append((request.url.path, json.loads(request.content)))
        return answers[request.url.path]

    client = httpx.Client(base_url="http://door", transport=httpx.MockTransport(door))
    return TestClient(create_page(Caller("http://door", "alpha", "k" * 40, "tryout", client), **more)), seen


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


def test_an_office_file_shows_where_it_lies():
    page, _ = page_with({"/v1/page": httpx.Response(200, json={"file": {"server": "DRIVE1", "path": "/Work/a b.pdf", "page": 1}})})
    assert page.get("/page/office/7/1").json()["file"]["path"] == "/Work/a b.pdf"


def test_with_office_files_it_opens_only_with_the_entry_key():
    entry = "e" * 32
    page, seen = page_with({"/v1/start": httpx.Response(202, json={"ticket": "t" * 24})}, groups=["staff"], entry=entry)
    for path in ("/", "/?key=wrong", "/look/abc", "/page/office/7/1"):
        assert page.get(path).status_code == 403
    assert page.post("/ask", json={"question": "x"}).status_code == 403 and not seen
    first = page.get(f"/?key={entry}", follow_redirects=False)
    assert first.status_code == 303 and first.headers["location"] == "/" and "HttpOnly" in first.headers["set-cookie"]
    assert page.get("/").status_code == 200 and page.post("/ask", json={"question": "x"}).status_code == 200
    assert seen[0][1]["readers"] == [{"user": "tryout", "groups": ["staff"]}]
    with pytest.raises(ValueError):
        page_with({}, groups=["staff"])

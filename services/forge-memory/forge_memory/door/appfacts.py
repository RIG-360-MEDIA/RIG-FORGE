"""Asks the app for a fixed question, signed with the firm's key, and takes only an answer the app signed for this request.

The grant is the app's own slip for the signed-in people; this side can only hand it back.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from collections.abc import Callable, Mapping
from typing import Any

import httpx

from .sign import AT, ONCE, SIGN, WINDOW, sign

log = logging.getLogger("forge.door")
PATH = "/api/forge-door/facts"
PROJECT_CARDS = 7
BIGGEST = 2 * 1024 * 1024

Post = Callable[[str, bytes, Mapping[str, str]], "httpx.Response"]


class NoFacts(RuntimeError):
    """The app did not give the fact. The words say which kind of trouble, never what was asked."""


def _post(url: str, body: bytes, headers: Mapping[str, str]) -> httpx.Response:
    return httpx.post(url, content=body, headers=dict(headers), timeout=20.0, follow_redirects=False)


class AppFacts:
    def __init__(self, base: str, key_of: Callable[[str], str | None], post: Post = _post, now: Callable[[], float] | None = None) -> None:
        import time

        self.url, self.key_of, self.post, self.now = f"{base.rstrip('/')}{PATH}", key_of, post, now or time.time

    def ask(self, firm: str, number: int, args: Mapping[str, Any] | None = None, grant: str = "") -> dict[str, Any]:
        key = self.key_of(firm)
        if not key:
            raise NoFacts("this firm has no key")
        body = json.dumps({"ask": number, "args": dict(args or {}), **({"grant": grant} if grant else {})}, ensure_ascii=False).encode()
        headers = sign(key, firm, PATH, body, at=int(self.now()))
        try:
            got = self.post(self.url, body, {"Content-Type": "application/json", **headers})
        except httpx.HTTPError as problem:
            raise NoFacts(f"the app can not be reached ({type(problem).__name__})") from None
        if got.status_code != 200:
            raise NoFacts(f"the app answered {got.status_code}")
        at, given = got.headers.get(AT, ""), got.headers.get(SIGN, "")
        text = "\n".join(["answer", firm, at, headers[ONCE], hashlib.sha256(got.content).hexdigest()])
        right = hmac.compare_digest(hmac.new(key.encode(), text.encode(), hashlib.sha256).hexdigest().encode(), given.encode())
        if not right or not at.isdigit() or abs(self.now() - int(at)) > WINDOW or len(got.content) > BIGGEST:
            raise NoFacts("the answer is not from the app")
        try:
            said = got.json()
            data = said["data"] if said["success"] is True else None
        except (ValueError, KeyError, TypeError):
            data = None
        if not isinstance(data, dict):
            raise NoFacts("the answer of the app can not be read")
        return data

    def project_cards(self, firm: str) -> list[dict[str, Any]]:
        """The firm's project list (fixed question 7), for the office library. Asked by the firm, not by a person."""
        return list(self.ask(firm, PROJECT_CARDS)["projects"])

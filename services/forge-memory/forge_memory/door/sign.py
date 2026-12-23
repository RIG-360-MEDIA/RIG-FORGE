"""Every request is signed with the key of one firm. The key decides which firm it is, never the words of the request."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from collections.abc import Callable, Mapping

WINDOW = 90  # seconds a signed request stays good
FIRM, AT, ONCE, SIGN = "x-forge-firm", "x-forge-time", "x-forge-once", "x-forge-sign"


class Refused(RuntimeError):
    """The request is not from who it says, too old, or was sent before. The caller is not told which."""


def _mark(key: str, firm: str, at: str, once: str, path: str, body: bytes) -> str:
    text = "\n".join([firm, at, once, path, hashlib.sha256(body).hexdigest()])
    return hmac.new(key.encode(), text.encode(), hashlib.sha256).hexdigest()


def sign(key: str, firm: str, path: str, body: bytes, *, at: int | None = None, once: str | None = None) -> dict[str, str]:
    when, one = str(int(time.time()) if at is None else at), once or secrets.token_hex(16)
    return {FIRM: firm, AT: when, ONCE: one, SIGN: _mark(key, firm, when, one, path, body)}


class Gate:
    """Remembers what it has seen, so a copied request is worth nothing. Keep it in one process."""

    def __init__(self, key_of: Callable[[str], str | None], now: Callable[[], float] = time.time) -> None:
        self.key_of, self.now = key_of, now
        self._seen: dict[str, float] = {}
        self._lock = threading.Lock()

    def check(self, headers: Mapping[str, str], path: str, body: bytes) -> str:
        """The firm this request belongs to, or Refused."""
        firm, at, once, given = (headers.get(name, "") for name in (FIRM, AT, ONCE, SIGN))
        key = self.key_of(firm)
        # An unknown firm costs the same work as a known one, so the answer time tells nothing.
        right = hmac.compare_digest(_mark(key or "no such firm", firm, at, once, path, body).encode(), given.encode())
        if key is None or not right or not at.isdigit() or len(once) < 16 or abs(self.now() - int(at)) > WINDOW:
            raise Refused
        with self._lock:
            now = self.now()
            self._seen = {k: until for k, until in self._seen.items() if until > now} if len(self._seen) > 5000 else self._seen
            if self._seen.get(f"{firm}:{once}", 0) > now:
                raise Refused
            self._seen[f"{firm}:{once}"] = now + 2 * WINDOW
        return firm

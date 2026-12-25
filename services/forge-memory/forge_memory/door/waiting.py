"""A hard question takes minutes, longer than a web line stays open. The app gets a ticket and picks the answer up with it.

Everything is kept in this one process. After a restart a ticket is not known any more and the question is asked again.
"""

from __future__ import annotations

import logging
import secrets
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from .rooms import Busy

log = logging.getLogger("forge.door")
DAY = 86400
Tell = Callable[[list[str]], None]
Show = Callable[[list[dict[str, Any]]], None]  # pages that may fit, shown before the answer; a later list replaces the earlier


class TooMany(RuntimeError):
    """This person has enough questions open, or asked enough for one day."""


class Told(RuntimeError):
    """A failure whose words may be shown to the one who asks."""

    def __init__(self, code: int, why: str) -> None:
        super().__init__(why)
        self.code, self.why = code, why


@dataclass
class _One:
    owner: tuple[str, str]
    state: str = "waiting"
    steps: list[str] = field(default_factory=list)
    pages: list[dict[str, Any]] = field(default_factory=list)
    more: dict[str, Any] = field(default_factory=dict)
    ended: float | None = None


class Waiting:
    """workers: questions at the same time. each: open questions of one person. line: open questions of all. keep: seconds an answer stays."""

    def __init__(self, workers: int, *, each: int = 3, line: int = 30, a_day: int = 400, keep: float = 900, now: Callable[[], float] = time.time) -> None:
        self.each, self.line, self.a_day, self.keep, self.now = each, line, a_day, keep, now
        self._pool = ThreadPoolExecutor(workers, thread_name_prefix="question")
        self._all: dict[str, _One] = {}
        self._asked: dict[tuple[str, str], int] = {}
        self._day = -1
        self._lock = threading.Lock()

    def count(self, firm: str, person: str) -> None:
        """One more question of this person today."""
        with self._lock:
            self._count((firm, person))

    def _count(self, owner: tuple[str, str]) -> None:
        today = int(self.now() // DAY)
        if today != self._day:
            self._day, self._asked = today, {}
        if self._asked.get(owner, 0) >= self.a_day:
            raise TooMany("enough questions for today")
        self._asked[owner] = self._asked.get(owner, 0) + 1

    def start(self, firm: str, person: str, work: Callable[[Tell, Show], dict[str, Any]]) -> str:
        owner, ticket = (firm, person), secrets.token_urlsafe(24)
        with self._lock:
            self._clean()
            still = [one for one in self._all.values() if one.ended is None]
            if sum(one.owner == owner for one in still) >= self.each:
                raise TooMany("your earlier questions are still being answered")
            if len(still) >= self.line:
                raise Busy
            self._count(owner)
            one = self._all[ticket] = _One(owner)
        self._pool.submit(self._work, one, work)
        return ticket

    def _work(self, one: _One, work: Callable[[Tell, Show], dict[str, Any]]) -> None:
        def tell(steps: list[str]) -> None:
            with self._lock:
                one.steps = list(steps)

        def show(pages: list[dict[str, Any]]) -> None:
            with self._lock:
                one.pages = list(pages)

        with self._lock:
            one.state = "working"
        try:
            state, more = "done", {"reply": work(tell, show)}
        except Told as problem:
            state, more = "failed", {"code": problem.code, "why": problem.why}
        except Exception:
            log.exception("a question failed")  # the reason stays on the server
            state, more = "failed", {"code": 500, "why": "something went wrong here"}
        with self._lock:
            one.state, one.more, one.ended = state, more, self.now()

    def look(self, firm: str, person: str, ticket: str) -> dict[str, Any] | None:
        """How far it is, with the answer when it is ready. None: no such ticket of this person."""
        with self._lock:
            self._clean()
            one = self._all.get(ticket)
            return {"state": one.state, "steps": list(one.steps), "pages": list(one.pages), **one.more} if one and one.owner == (firm, person) else None

    def _clean(self) -> None:
        old = self.now() - self.keep
        self._all = {ticket: one for ticket, one in self._all.items() if one.ended is None or one.ended > old}

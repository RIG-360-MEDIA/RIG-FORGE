"""The desks behind the door. A desk is lent to one request at a time, and a broken one is thrown away."""

from __future__ import annotations

import json
import logging
import queue
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

log = logging.getLogger("forge.door")


class Busy(RuntimeError):
    """All desks are taken for too long."""


class Pool:
    """At most `size` desks. Each is made when it is first needed."""

    def __init__(self, make: Callable[[], Any], size: int, wait: float) -> None:
        self.make, self.wait = make, wait
        self._free: queue.LifoQueue = queue.LifoQueue()
        for _ in range(size):
            self._free.put(None)

    @contextmanager
    def desk(self) -> Iterator[Any]:
        try:
            desk = self._free.get(timeout=self.wait)
        except queue.Empty:
            raise Busy from None
        good = False
        try:
            if desk is not None and not desk.alive():  # the database was away for a moment
                desk.close()
                desk = None
            desk = desk or self.make()
            yield desk
            good = True
        except (psycopg.OperationalError, psycopg.InterfaceError):
            raise  # the connection is broken: this desk is not used again
        except BaseException:
            good = True
            raise
        finally:
            if not good and desk is not None:
                try:
                    desk.close()
                except psycopg.Error:
                    log.warning("a broken desk could not be closed")
            self._free.put(desk if good else None)


@dataclass(frozen=True)
class FirmRoom:
    firm: str
    database: str
    build: str
    in_house: bool  # may this firm read papers we may not hand out?


@dataclass(frozen=True)
class Plan:
    """Which library and which firms this door serves. Lives in a file on the server, never in code."""

    law: str
    law_build: str
    firms: dict[str, FirmRoom]

    @classmethod
    def read(cls, file: Path) -> Plan:
        raw = json.loads(file.read_text(encoding="utf8"))
        firms = {key: FirmRoom(key, f"forge_firm_{key}", one["build"], bool(one.get("in_house", False))) for key, one in raw["firms"].items()}
        return cls(raw["law"]["database"], raw["law"]["build"], firms)

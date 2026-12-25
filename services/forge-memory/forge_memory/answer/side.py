"""Talks with our model that do not need each other go on side by side: the model server answers several at once."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from typing import Any


def side_by_side(jobs: Iterable[Callable[[], Any]], at_once: int) -> list[Any]:
    """The results in the order of the jobs. Every job writes into the diary of the same question. The first failure is raised when all are done."""
    jobs = list(jobs)
    if at_once < 2 or len(jobs) < 2:
        return [job() for job in jobs]
    with ThreadPoolExecutor(min(at_once, len(jobs))) as pool:
        waiting = [pool.submit(copy_context().run, job) for job in jobs]
    return [one.result() for one in waiting]

"""What happened on the way to an answer: which passages were handed to our model and how much of each, what it wrote, what the checks threw out and why.

Kept for every answer of an exam, so that a wrong one shows its cause without asking again. It holds words of the question and the pages:
it goes with the answer into the private work folder and nowhere else."""

from __future__ import annotations

from contextvars import ContextVar
from typing import Any

_open: ContextVar[list[dict[str, Any]] | None] = ContextVar("diary", default=None)


def begin() -> list[dict[str, Any]]:
    """A new diary for one question. Threads that belong to the same question must be started with a copy of this context."""
    pages: list[dict[str, Any]] = []
    _open.set(pages)
    return pages


def note(step: str, **facts: Any) -> None:
    pages = _open.get()
    if pages is not None:
        pages.append({"step": step, **facts})

"""The app's facts for one question: pick, ask, and hand the rows on as they are. Nothing here goes to a model."""

from __future__ import annotations

import logging
from typing import Any

from .appfacts import AppFacts, NoFacts
from ..read.ask import Model
from .pick import Picked
from .pick_model import pick_with

log = logging.getLogger("forge.door")

NOT_NOW = "I could not reach the project list in Forge just now. Please try again in a few minutes."
HERE = "This is what Forge shows right now."


def picked_for(app: AppFacts | None, model: Model | None, question: str, grant: str) -> Picked:
    return pick_with(model, question) if app is not None and grant else Picked()


def facts_for(app: AppFacts | None, firm: str, picked: Picked, grant: str) -> tuple[list[dict[str, Any]], bool]:
    """The facts, and whether one could not be had. A missing fact must never read as "there is none"."""
    got: list[dict[str, Any]] = []
    for ask in picked.asks if app else ():
        try:
            data = app.ask(firm, ask.number, ask.args, grant)
            got.append({key: data[key] for key in ("from", "title", "total", "rows", "at")})
        except (NoFacts, KeyError) as problem:
            log.warning("an app fact was not given: %s", problem)
            return got, True
    return got, False


def reply_with(facts: list[dict[str, Any]], failed: bool) -> dict[str, Any]:
    """A reply that holds only app facts, in the shape of every other reply of the door."""
    return {"answer": None, "status": "answered", "language": "en", "text": NOT_NOW if failed else HERE, "missing": "", "warnings": [], "note": "", "place": None,
            "parts": [], "open": [], "looked": [], "closest": [], "seconds": {}, "pictures": [], "held": True, "facts": facts}

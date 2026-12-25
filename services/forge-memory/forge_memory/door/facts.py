"""The app's facts for one question: pick, ask, and hand the rows on as they are. Nothing here goes to a model."""

from __future__ import annotations

import logging
from typing import Any

from .appfacts import AppFacts, NoFacts
from ..read.ask import Model
from .pick import Picked
from .pick_model import pick_with
from .pick_plain import suggestion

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


KIND = {1: "projects", 2: "one project", 3: "tasks", 4: "tickets", 5: "people", 6: "payments", 8: "your calendar", 9: "your mail"}
STATE = {"TODO": "not started", "IN_PROGRESS": "in progress", "ON_HOLD": "on hold"}


def understood(picked: Picked) -> str:
    """Said when words of the message are unexplained: which fixed question was taken, so a wrong reading is seen at once."""
    if not any(ask.unexplained for ask in picked.asks):
        return HERE
    said = []
    for ask in picked.asks:
        args = ask.args
        more = [STATE.get(args["status"], args["status"].lower()) if "status" in args else "", f"{args['priority'].lower()} priority" if "priority" in args else "",
                "late" if args.get("late") else "", f"due {args['due']}" if "due" in args else "", f"finished {args['done']}" if "done" in args else "",
                {True: "working now", False: "not working now", None: ""}[args.get("working")], "yours" if args.get("mine") else ""]
        extra = ", ".join(word for word in more if word)
        said.append(f"{KIND.get(ask.number, 'the app')}{f' ({extra})' if extra else ''}")
    return f"I understood this as a question about {' and '.join(said)}. If you meant something else, please say it differently."


def ask_back(picked: Picked) -> dict[str, Any]:
    """The person is asked, nothing is looked up."""
    said = " or ".join(f'"{suggestion(ask)}"' for ask in picked.unsure)
    return {**reply_with([], False, f"I am not sure I read that right, so I have not looked it up. Did you mean: {said}? If so, type it like that."), "status": "ask"}


def reply_with(facts: list[dict[str, Any]], failed: bool, said: str = HERE) -> dict[str, Any]:
    """A reply that holds only app facts, in the shape of every other reply of the door."""
    return {"answer": None, "status": "answered", "language": "en", "text": NOT_NOW if failed else said, "missing": "", "warnings": [], "note": "", "place": None,
            "parts": [], "open": [], "looked": [], "closest": [], "seconds": {}, "pictures": [], "held": True, "facts": facts}

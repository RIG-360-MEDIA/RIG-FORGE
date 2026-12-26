"""For the app: each state with what the library holds, its last exam and its known gaps; and what changed in rules a person used."""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import psycopg

from ..answer.known import Known
from ..answer.open import Desk
from ..search.found import Hit

log = logging.getLogger("forge.door")


def _tested(row: Any) -> dict[str, Any] | None:
    """Only a full result counts. Anything else is "not tested yet", never a score."""
    try:
        return {"right": int(row["right"]), "asked": int(row["asked"]), "dangerous": int(row["dangerous"]), "when": str(row["when"])} if int(row["asked"]) > 0 else None
    except (KeyError, TypeError, ValueError):
        return None


def states_of(places: Known, file: Path | None) -> list[dict[str, Any]]:
    """file: {"<state>": {"right", "asked", "dangerous", "when", "gaps": [text]}}, written after each exam. Without it nothing is tested."""
    try:
        told = json.loads(file.read_text("utf-8")) if file else {}
        told = told if isinstance(told, dict) else {}
    except (OSError, ValueError):
        log.warning("the file of the states could not be read")
        told = {}
    country = {number for number, (_, up, _) in places.by_id.items() if up is None}
    listed = []
    for number, (name, up, _) in places.by_id.items():
        if up not in country:
            continue
        papers = sum(places.by_id[one][2] for one in places.inside(number).values())
        row = told.get(name) if isinstance(told.get(name), dict) else {}
        gaps = [str(gap) for gap in row.get("gaps", [])][:20] if isinstance(row.get("gaps", []), list) else []
        listed.append({"name": name, "papers": int(papers), "score": _tested(row), "gaps": gaps if papers else ["no papers in the library", *gaps]})
    return sorted(listed, key=lambda one: one["name"])


def changes_of(law: Desk, seal: str, pieces: Sequence[int]) -> list[dict[str, Any]]:
    """Later papers that change the clauses of these pieces, as the library knows them today."""
    if not pieces:
        return []
    rows = law.chat.execute("SELECT for_piece, piece_id, clause FROM rule_changes(%s, %s)", (seal, list(pieces))).fetchall()
    return [{"for": used, "piece": changer, "clause": clause} for used, changer, clause in rows]


def rules_used(law: Desk, seal: str, hits: Sequence[Hit]) -> dict[str, Any] | None:
    """The pieces of rules behind an answer and what already changed them then: kept by the app, to tell the person when more changes come."""
    used = {hit.piece: hit for hit in hits if hit.origin == "law" and hit.piece}
    if not used:
        return None
    try:
        changes = sorted({one["piece"] for one in changes_of(law, seal, list(used))})
    except psycopg.Error as problem:
        log.warning("changes of the rules used were not read: %s", type(problem).__name__)
        return None
    return {"pieces": [{"piece": hit.piece, "paper": hit.paper, "page": hit.page} for hit in used.values()][:40], "changes": changes[:200]}

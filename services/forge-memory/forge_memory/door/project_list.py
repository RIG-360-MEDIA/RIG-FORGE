"""The app's project list, written for the office library: `python -m forge_memory.door.project_list <firm> --out <file>`.

The file holds names of projects and clients: it stays on the firm's own server.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from .. import secrets_store
from ..config import Settings
from .appfacts import AppFacts, NoFacts


def for_the_library(cards: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """The form `forge_memory.office.cards --projects` reads. What is not known stays empty; a project nobody may see is left out."""
    projects = []
    for card in cards:
        who = [f"user:{user}" for user in card.get("users", [])]
        if who:
            projects.append({"ref": "app:" + re.sub(r"[^A-Za-z0-9_-]", "_", str(card["id"])), "name": card["name"], "codes": [card["code"]] if card.get("code") else [],
                             "also_called": [], "client": card.get("client") or None, "address": card.get("siteAddress") or None, "town": card.get("town") or None,
                             "plot": None, "who": who})
    return {"version": 1, "projects": projects}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="The app's project list, for the office library.")
    parser.add_argument("firm", help="the firm's key, as in the door's file")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    settings = Settings.from_env()
    app = AppFacts(os.environ["FORGE_APP_URL"], lambda firm: secrets_store.read(settings.secrets_dir, f"forge_firm_{firm}", "door.key"))
    try:
        listed = for_the_library(app.project_cards(args.firm))
    except NoFacts as problem:
        print(f"no list: {problem}", file=sys.stderr)
        return 1
    args.out.touch(mode=0o600, exist_ok=True)
    args.out.write_text(json.dumps(listed, ensure_ascii=False, indent=1), encoding="utf8")
    print(f"{len(listed['projects'])} projects written")
    return 0


if __name__ == "__main__":
    sys.exit(main())

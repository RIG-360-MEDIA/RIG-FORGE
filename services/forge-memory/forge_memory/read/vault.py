"""Papers from the collector's folder. That folder is only read; nothing is ever written, moved or deleted there."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Found:
    file: Path
    fingerprint: str
    title: str
    address: str
    site: str
    state: str
    printed_date: str
    in_house: bool


def files_of(folders: Sequence[Path]) -> dict[str, Path]:
    """All files by their fingerprint, looked at once: asking a slow disk again for each paper takes minutes."""
    held: dict[str, Path] = {}
    for folder in folders:
        for place in (folder / "files" / "open", folder / "files" / "in-house-only", folder):
            for file in sorted(place.iterdir()) if place.is_dir() else ():
                held.setdefault(file.name.split(".", 1)[0], file)
    return held


def papers(vault: Path, state: str, *, more_folders: Sequence[Path] = (), held: Mapping[str, Path] | None = None) -> Iterator[Found]:
    """Every different file of one state once. Titles are what the site called it: a hint, not the truth."""
    seen: set[str] = set()
    held = files_of((vault, *more_folders)) if held is None else held
    with (vault / "papers.jsonl").open(encoding="utf8") as lines:
        for line in lines:
            row = json.loads(line)
            fingerprint = row.get("sha256")
            if row.get("state") != state or not fingerprint or fingerprint in seen:
                continue
            file = held.get(fingerprint)
            if file is None:
                continue
            seen.add(fingerprint)
            yield Found(file, fingerprint, row.get("title") or "(no name)", row.get("url") or "", row.get("site") or "", state,
                        row.get("date_on_page") or "", "in-house-only" in file.parts or row.get("group") == "in-house-only")

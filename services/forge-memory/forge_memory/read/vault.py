"""Papers from the collector's folder. That folder is only read; nothing is ever written, moved or deleted there."""

from __future__ import annotations

import json
from collections.abc import Iterator, Sequence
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


def _file_of(folders: Sequence[Path], fingerprint: str) -> Path | None:
    for folder in folders:
        for place in (folder / "files" / "open", folder / "files" / "in-house-only", folder):
            hit = next(iter(place.glob(f"{fingerprint}.*")), None) if place.is_dir() else None
            if hit:
                return hit
    return None


def papers(vault: Path, state: str, *, more_folders: Sequence[Path] = ()) -> Iterator[Found]:
    """Every different file of one state once. Titles are what the site called it: a hint, not the truth."""
    seen: set[str] = set()
    with (vault / "papers.jsonl").open(encoding="utf8") as lines:
        for line in lines:
            row = json.loads(line)
            fingerprint = row.get("sha256")
            if row.get("state") != state or not fingerprint or fingerprint in seen:
                continue
            file = _file_of((vault, *more_folders), fingerprint)
            if file is None:
                continue
            seen.add(fingerprint)
            yield Found(file, fingerprint, row.get("title") or "(no name)", row.get("url") or "", row.get("site") or "", state,
                        row.get("date_on_page") or "", "in-house-only" in file.parts or row.get("group") == "in-house-only")

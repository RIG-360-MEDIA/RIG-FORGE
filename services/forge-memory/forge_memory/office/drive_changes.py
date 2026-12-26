"""What changed on the office drive since the last look. Nothing here writes anywhere but in our own state folder.

The list of all files comes from the connector's own index (one request per drive, much cheaper than walking the folders ourselves).
That index does not see every folder, and a walk can be cut short, so a file that is missing from it is not yet gone: its folder is asked first.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path

from .listing import Entry, entry_of

LOCAL = ("127.0.0.1", "localhost", "::1")
INDEX_DEPTH = 9  # the connector walks folders down to here (NAS_INDEX_DEPTH) ...
UNSEEN = re.compile(r"(?i)(backup|recycle|system volume information|\$recycle|\.tmp$)")  # ... and leaves these out (its DENY_DIR)
SHORT = 0.8  # a list with less than this share of what we know from a drive is a cut-off walk
MANY, SHARE = 20, 0.1  # more files gone than this from one drive looks like a broken list

Folders = dict[str, bool]  # name -> is it a folder


class Connector:
    def __init__(self, address: str, wait: float = 300) -> None:
        if urllib.parse.urlsplit(address).hostname not in LOCAL:
            raise ValueError("the connector must be on this computer (use a tunnel)")
        self.address, self.wait = address.rstrip("/"), wait
        self.open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open

    def _ask(self, route: str, **question: object) -> dict | None:
        try:
            with self.open(f"{self.address}/{route}?{urllib.parse.urlencode(question)}", timeout=self.wait) as answer:
                return json.load(answer)
        except (urllib.error.URLError, OSError, ValueError):
            return None

    def servers(self) -> list[str]:
        got = self._ask("health")
        return list(got.get("servers", [])) if got else []

    def files(self, server: str) -> list[Entry] | None:
        """Every file of one drive that has a name with a dot; None when the connector has no whole index of it now."""
        got = self._ask("search", server=server, q=".", limit=10_000_000)
        if not got or got.get("source") != "index" or got.get("truncated"):
            return None
        found = []
        for row in got["results"]:
            if not row.get("isDir"):
                try:
                    found.append(entry_of([server, row["path"], row["size"], row["mtime"]]))
                except (ValueError, KeyError, OverflowError):
                    continue
        return found

    def folder(self, server: str, path: str) -> Folders | None:
        got = self._ask("list", server=server, path=path)
        return None if got is None else {item["name"]: bool(item["isDir"]) for item in got["items"]}


def unseen(entry: Entry) -> bool:
    """True when the connector's index never shows this file, so that its absence says nothing."""
    folders = entry.folders
    return len(folders) > INDEX_DEPTH or "." not in entry.name or any(UNSEEN.search(folder) for folder in folders)


@dataclass
class Changes:
    new: list[Entry] = field(default_factory=list)
    changed: list[Entry] = field(default_factory=list)
    missing: list[Entry] = field(default_factory=list)  # not in the index; still to be confirmed
    short: list[str] = field(default_factory=list)  # drives whose list looks cut off: nothing counts as missing there


def compare(before: Mapping[str, Entry], seen: Mapping[str, list[Entry]]) -> Changes:
    """before: what we knew, by place. seen: the files of each drive whose list we got."""
    found, out = {}, Changes()
    for entries in seen.values():
        for entry in entries:
            found[entry.place] = entry
            old = before.get(entry.place)
            if old is None:
                out.new.append(entry)
            elif (old.size, old.modified) != (entry.size, entry.modified):
                out.changed.append(entry)
    known: dict[str, list[Entry]] = {}
    for entry in before.values():
        if entry.server in seen and not unseen(entry):
            known.setdefault(entry.server, []).append(entry)
    for server, entries in known.items():
        absent = [entry for entry in entries if entry.place not in found]
        if len(entries) - len(absent) < SHORT * len(entries) and len(absent) > MANY:
            out.short.append(server)
        else:
            out.missing.extend(absent)
    return out


def confirm(missing: Iterable[Entry], folder: Callable[[str, str], Folders | None], budget: int = 300) -> list[Entry]:
    """Of the missing files, those whose folder says they are not there. When in doubt a file stays; budget: folders asked at most."""
    asked: dict[tuple[str, str], Folders | None] = {}

    def look(server: str, path: str) -> Folders | None:
        if (server, path) not in asked:
            if len(asked) >= budget:
                return None
            asked[server, path] = folder(server, path)
        return asked[server, path]

    def gone(entry: Entry) -> bool:
        parts = [part for part in entry.path.split("/") if part]
        for depth in range(len(parts) - 1, -1, -1):  # the nearest folder that answers decides
            held = look(entry.server, "/" + "/".join(parts[:depth]))
            if held is not None:
                return parts[depth] not in held
        return False

    out = [entry for entry in missing if gone(entry)]
    for server in {entry.server for entry in out}:
        if sum(entry.server == server for entry in out) > MANY and not asked.get((server, "/")):
            out = [entry for entry in out if entry.server != server]  # an empty drive is a broken drive
    return out


def write_private(file: Path, text: str) -> None:
    """Whole or not at all, and readable by us only."""
    part = file.with_name(file.name + ".part")
    with os.fdopen(os.open(part, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), "w", encoding="utf8") as handle:
        handle.write(text)
    part.replace(file)


def write_list(file: Path, entries: Iterable[Entry]) -> None:
    write_private(file, "".join(json.dumps(list(entry.key)) + "\n" for entry in entries))

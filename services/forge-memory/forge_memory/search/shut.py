"""Folders of the office drive that the app has shut for a person. The app sends them with every question, so a change there counts at once.
They hold before anything is read: what is shut is never shown to the model either."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Shut:
    server: str | None  # None: on every server
    folder: str


def _plain(path: str) -> str:
    """'/A//b/' and '\\\\A\\\\b' are both '/a/b', like in the app (lib/nas/folder-policy.ts, normalizePath)."""
    return "/" + "/".join(part for part in path.replace("\\", "/").split("/") if part and part != ".").lower()


def is_shut(place: str | None, folders: Sequence[Shut] | None) -> bool:
    """folders None: the app did not say what is shut, so everything is. A place that nobody knows is shut as soon as anything is."""
    if folders is None:
        return True
    if not folders:
        return False
    if not place:
        return True
    if place.startswith("/") or "/" not in place:  # not on the office drive, for example an original on this server
        return False
    server, _, rest = place.partition("/")
    path = _plain(rest)
    return any((one.server is None or one.server.lower() == server.lower())
               and (_plain(one.folder) == "/" or path == _plain(one.folder) or path.startswith(_plain(one.folder) + "/")) for one in folders)


def shut_for_any(readers: Iterable[Sequence[Shut] | None]) -> tuple[Shut, ...] | None:
    """In a group, what is shut for one is shut for all."""
    out: dict[Shut, None] = {}
    for folders in readers:
        if folders is None:
            return None
        out.update(dict.fromkeys(folders))
    return tuple(out)

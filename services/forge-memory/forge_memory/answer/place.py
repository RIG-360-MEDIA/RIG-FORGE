"""A place as a question means it."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Place:
    id: int
    name: str
    not_held: str = ""  # a town inside it that is meant, but that we hold no paper for: other towns' rules never count then
    state: str = ""  # the state a town lies in

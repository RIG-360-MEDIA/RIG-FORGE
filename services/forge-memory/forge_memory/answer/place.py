"""A place as a question means it."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Place:
    id: int
    name: str
    not_held: str = ""  # a town inside it that is meant, but that we hold no paper for: other towns' rules never count then
    state: str = ""  # the state a town lies in
    alone: bool = False  # only rules of this very place and those above it: the country asked for its own rules, not for those of all states

    @property
    def strict(self) -> bool:
        """Rules that count only in a town or state inside this place are left out."""
        return self.alone or bool(self.not_held)

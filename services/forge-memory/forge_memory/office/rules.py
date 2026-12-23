"""Who may see a folder. The rules lie in a file on the server; without a good file nothing is read and nothing is loaded.

{"default": ["group:staff"], "rules": [{"server": "one", "prefix": "/Accounts", "who": "nobody"}, {"server": "one", "prefix": "/Board", "who": ["user:1"]}]}
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from functools import reduce
from pathlib import Path

NOBODY: tuple[str, ...] = ()
NAME = re.compile(r"^(user|group):[^,|\s][^,|\n]{0,99}$")
WIDE = {"group:staff": 1, "group:everyone": 2}  # groups that hold everybody who has a name of his own


class RulesError(RuntimeError):
    """The file with the folder rules is missing or wrong."""


def _fold(text: str) -> str:
    return unicodedata.normalize("NFC", text).casefold()


def parts_of(path: str) -> tuple[str, ...]:
    """Whole folder names, so "/A" is never the beginning of "/AB"."""
    return tuple(part for part in re.split(r"[\\/]+", _fold(path)) if part)


def _covers(names: tuple[str, ...], one: str) -> bool:
    return one in names or any(WIDE[name] > WIDE.get(one, 0) for name in names if name in WIDE)


def stricter(one: tuple[str, ...], two: tuple[str, ...]) -> tuple[str, ...]:
    """Only names that both allow. Somebody named in one list is allowed by a wide group in the other; the wide group itself is not kept."""
    return tuple(sorted({name for name in one if _covers(two, name)} | {name for name in two if _covers(one, name)}))


def strictest(lists: Iterable[tuple[str, ...]]) -> tuple[str, ...]:
    found = list(lists)
    return reduce(stricter, found) if found else NOBODY


def _names(who: object, where: str) -> tuple[str, ...]:
    if who == "nobody":
        return NOBODY
    if not isinstance(who, list) or not who or not all(isinstance(name, str) and NAME.match(name) for name in who):
        raise RulesError(f"{where}: write \"nobody\" or a list of names like group:staff")
    return tuple(sorted(set(who)))


@dataclass(frozen=True)
class Rights:
    """The rules together with the list: a file with copies has the rights of its strictest copy, wherever it is asked for."""

    rules: Rules
    shared: Mapping[tuple[str, str], tuple[str, ...]]

    def who(self, server: str, path: str) -> tuple[str, ...]:
        found = self.shared.get((server, path))
        return self.rules.who(server, path) if found is None else found


@dataclass(frozen=True)
class Rules:
    default: tuple[str, ...]
    table: Mapping[tuple[str, tuple[str, ...]], tuple[str, ...]]

    def who(self, server: str, path: str) -> tuple[str, ...]:
        """The rule of the nearest folder above the file. Nothing means: nobody."""
        own, parts = _fold(server), parts_of(path)
        for n in range(len(parts), -1, -1):
            found = self.table.get((own, parts[:n]))
            if found is not None:
                return found
        return self.default

    @property
    def mark(self) -> str:
        """The same for two files that say the same, to see whether both halves work with one set of rules."""
        text = json.dumps([self.default, sorted((server, parts, who) for (server, parts), who in self.table.items())])
        return hashlib.sha256(text.encode()).hexdigest()

    def unused(self, places: Iterable[tuple[str, str]]) -> list[int]:
        """Numbers of the rules that fit no file at all: often a name that was written wrongly, and then a folder is open by mistake."""
        used: set[tuple[str, tuple[str, ...]]] = set()
        for server, path in places:
            own, parts = _fold(server), parts_of(path)
            used.update((own, parts[:n]) for n in range(len(parts) + 1))
        return [n for n, key in enumerate(self.table, 1) if key not in used]

    @staticmethod
    def read(file: Path) -> Rules:
        try:
            data = json.loads(file.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError) as problem:
            raise RulesError(f"the rules can not be read ({type(problem).__name__})") from None
        if not isinstance(data, dict) or set(data) != {"default", "rules"} or not isinstance(data["rules"], list):
            raise RulesError("the rules need exactly two parts: default and rules")
        table: dict[tuple[str, tuple[str, ...]], tuple[str, ...]] = {}
        for n, rule in enumerate(data["rules"], 1):
            if not isinstance(rule, dict) or set(rule) != {"server", "prefix", "who"}:
                raise RulesError(f"rule {n} needs server, prefix and who")
            if not all(isinstance(rule[part], str) and rule[part].strip() for part in ("server", "prefix")) or rule["prefix"].strip()[0] not in "/\\":
                raise RulesError(f"rule {n}: the folder must be written from the top, like /Accounts")
            if any(part in (".", "..") for part in parts_of(rule["prefix"])):
                raise RulesError(f"rule {n}: the folder is not plain")
            key, who = (_fold(rule["server"].strip()), parts_of(rule["prefix"])), _names(rule["who"], f"rule {n}")
            if table.get(key, who) != who:
                raise RulesError(f"rule {n} says something else about a folder that already has a rule")
            table[key] = who
        return Rules(_names(data["default"], "default"), table)

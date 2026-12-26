"""In which order the passages found are taken. Several searches (by meaning and by exact words, in each wording of the question) are
counted together, and a small second model that reads question and passage side by side may move passages up. It never decides alone, and
when it does not answer in time the search goes on without it."""

from __future__ import annotations

import json
import logging
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Sequence
from typing import Protocol

from ..read.letters import whole_words
from .found import Hit

log = logging.getLogger("forge.search")

STEP = 20  # how slowly a later place in a list counts less
READ = 24  # passages the second model reads for one search
LONG, LONG_HINDI = 1300, 900  # signs of one passage: an Indian script needs more room for the same words
HEAD, TITLES = 200, 200
LONGEST_QUESTION = 300  # longer is no question but the text of a rule that is looked for again
OWN = ("127.0.0.1", "localhost", "::1")


class Sorter(Protocol):
    def order(self, question: str, texts: Sequence[str]) -> list[int] | None:
        """The numbers of the texts, the best first. None: no answer in time."""


def counted(lists: Sequence[Sequence[int]]) -> list[int]:
    """One order out of several: what stands high in many lists comes first."""
    points: dict[int, float] = {}
    for one in lists:
        for place, piece in enumerate(dict.fromkeys(one)):
            points[piece] = points.get(piece, 0.0) + 1 / (STEP + place)
    return sorted(points, key=lambda piece: -points[piece])


def by_wording(pairs: Sequence[tuple[Sequence[int], Sequence[int]]]) -> list[int]:
    """Every wording of the question counts the same. pairs: for each wording what the meaning and what the exact words found."""
    return counted([counted(pair) for pair in pairs])


def window(hit: Hit, question: str) -> str:
    """The part of a passage that shares most words with the question, under its heading; of a table also the titles of its columns."""
    body = hit.body
    size = LONG if len(re.findall(r"[^\x00-\x7f]", body)) < 0.2 * len(body) else LONG_HINDI
    head = hit.heading[-HEAD:]
    if len(body) <= size * 1.15:
        return f"{head}\n{body}"
    asked, step = _words(question), size // 2
    parts = [body[start:start + size] for start in range(0, len(body) - step, step)]
    best = max(range(len(parts)), key=lambda n: (len(asked & _words(parts[n])), -n))
    titles = f"{body[:TITLES]}\n" if hit.kind == "table" and best else ""
    return f"{head}\n{titles}{parts[best]}"


def _words(text: str) -> set[str]:
    return {*whole_words(text, 3), *re.findall(r"\d{3,}", text)}


def moved_up(ids: Sequence[int], known: dict[int, Hit], question: str, sorter: Sorter) -> list[int] | None:
    """The first passages once more, read by the second model; its order and the old one count the same. None: it did not answer."""
    top = list(ids[:READ])
    order = sorter.order(question, [window(known[piece], question) for piece in top])
    return None if order is None else [*counted([top, [top[n] for n in order]]), *ids[READ:]]


class SecondReader:
    """A small model on our own computer that says how well a passage fits a question (llama.cpp, "rerank")."""

    def __init__(self, url: str, wait: float = 1.5) -> None:
        if urllib.parse.urlsplit(url).hostname not in OWN:
            raise ValueError("the second reader must run on this computer: questions never leave it")
        self.url, self.wait = url.rstrip("/"), wait

    @classmethod
    def from_env(cls) -> SecondReader | None:
        """Without the setting the search works alone."""
        url = os.environ.get("FORGE_SECOND_READER_URL", "").strip()
        return cls(url, float(os.environ.get("FORGE_SECOND_READER_WAIT", "1.5"))) if url else None

    def order(self, question: str, texts: Sequence[str]) -> list[int] | None:
        if not texts:
            return []
        body = json.dumps({"query": question, "documents": list(texts)}).encode()
        request = urllib.request.Request(f"{self.url}/v1/rerank", body, {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=self.wait) as reply:
                points = {int(row["index"]): float(row["relevance_score"]) for row in json.load(reply)["results"]}
        except (OSError, ValueError, KeyError, TypeError) as problem:  # URLError and time-outs are OSErrors
            log.warning("the second reader gave nothing (%s): the search goes on without it", type(problem).__name__)
            return None
        if set(points) != set(range(len(texts))):
            log.warning("the second reader left passages out: the search goes on without it")
            return None
        return sorted(points, key=lambda n: -points[n])

"""A passage that is too long for one reading. The sentences that speak of the thing stay, with the provisos behind them; what is left out is said."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from .beside import BANS, GOES_ON, LEANS, _shares, _topic
from .check import _sentences
from .measures import shorten_table

LEFT_OUT = "(… left out …)"


def shorten(body: str, room: int, facts: Mapping[str, float], about: str = "") -> str:
    """At most room letters of a passage, or all of it when it fits."""
    if len(body) <= room:
        return body
    lines, rows = body.split("\n"), sum(line.startswith("|") for line in body.split("\n"))
    if rows * 2 > len(lines):
        return shorten_table(body, room, facts, about)
    return shorten_text(body, room, about)


def _worth(sentences: Sequence[str], about: set[str]) -> list[float]:
    """How much each sentence speaks of the thing asked for. A word that stands in nearly every sentence says little."""
    topics = [_topic(line) for line in sentences]
    often = {word: sum(_shares({word}, topic) for topic in topics) for word in about}
    worth = [sum(1 / often[word] ** 0.5 for word in about if often[word] and _shares({word}, topic)) for topic in topics]
    for n in range(1, len(worth)):  # a proviso is worth as much as the rule it leans on, a ban a little more than its words
        if LEANS.match(sentences[n]) or GOES_ON.match(sentences[n]):
            worth[n] = max(worth[n], worth[n - 1] * 0.95)
        elif worth[n] and BANS.search(sentences[n]):
            worth[n] *= 1.2
    return worth


def shorten_text(body: str, room: int, about: str) -> str:
    sentences, words = _sentences(body), _topic(about)
    if len(sentences) < 2 or not words:
        return body[:room]
    worth = _worth(sentences, words)
    left, kept = room - len(sentences[0]) - 1, {0}  # the first one names what the passage is about
    for n in sorted(range(1, len(sentences)), key=lambda n: (-worth[n], n)):
        need = len(sentences[n]) + 1 + (0 if n - 1 in kept else len(LEFT_OUT) + 1)
        if need <= left:
            kept.add(n)
            left -= need
    out: list[str] = []
    for n, sentence in enumerate(sentences):
        if n in kept:
            out.append(sentence.strip())
        elif not out or out[-1] != LEFT_OUT:
            out.append(LEFT_OUT)
    return "\n".join(out)

"""Do two passages say the same sentence? Counted in rows of four words, so another figure, a new word or a misread letter in between does not matter."""

from __future__ import annotations

import re

SAME_PHRASES = 3  # so many rows of four words in common, and a change speaks of this very rule
OF_ANY_CHANGE = frozenset("following substituted inserted omitted namely figure figures words after shall clause rules under these building buildings government minimum maximum exceed exceeding where which there"
                          " amendment municipality panchayat municipal corporation".split())


def phrases(text: str) -> set[tuple[str, ...]]:
    """Four words in a row that say something: two of them are longer ones, and not those that every changing paper and every limit uses."""
    words = re.findall(r"[^\W\d_]+", text.lower())
    rows = [tuple(words[n:n + 4]) for n in range(len(words) - 3)]
    return {row for row in rows if sum(len(word) > 4 and word not in OF_ANY_CHANGE for word in row) >= 2}


def repeats(rule: str, change: str) -> bool:
    """The change prints a sentence of this very rule again."""
    return len(phrases(rule) & phrases(change)) >= SAME_PHRASES

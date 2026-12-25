"""Where the columns of a table stand on the page. Every way to cut the page from left to right is tried, and the one is taken in which
most figures and words of each column lie in its strip."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence

import numpy as np

MOST_CUTS = 90
STEP = 0.002  # share of the page
FIGURE_COUNTS = 2.0  # as much as this many words


def cuts_of(spans: Sequence[tuple[float, float]]) -> list[tuple[float, float]]:
    """Places where few words are cut through, with a small bonus for wide clear strips. The best place is the middle of a strip."""
    grid = np.arange(0.0, 1.0 + STEP, STEP)
    lefts, rights = np.sort([a for a, _ in spans]), np.sort([b for _, b in spans])
    over = np.searchsorted(lefts, grid, "right") - np.searchsorted(rights, grid, "left")
    found, start = [], 0
    for n in range(1, len(grid) + 1):
        if n == len(grid) or over[n] != over[start]:
            low = (start == 0 or over[start - 1] > over[start]) and (n == len(grid) or over[n] > over[start])
            if low:
                found.append((float(over[start]), start, n - 1))
            start = n
    found.sort(key=lambda one: (one[0], one[1] - one[2]))
    chosen = sorted(found[:MOST_CUTS], key=lambda one: one[1])
    return [(float(grid[(a + b) // 2]), min(b - a, 25) * 0.004 - 0.05 * over_ / max(1, len(spans) ** 0.5)) for over_, a, b in chosen]


def sides_of(columns: Sequence[Counter[str]], page: Sequence[tuple[str, float, float]]) -> list[float] | None:
    """columns: the figures and words of each column. page: (text, left, right) of each word there. Returns the places between the columns."""
    if len(columns) < 2:
        return []
    if not page:
        return None
    cuts = cuts_of([(left, right) for _, left, right in page])
    inner = [cut for cut in cuts if 0 < cut[0] < 1]
    places = [0.0, *(x for x, _ in inner), 1.0]
    bonus = np.array([0.0, *(b for _, b in inner), 0.0])
    if len(places) <= len(columns):
        return None
    middles = np.array([(left + right) / 2 for _, left, right in page])
    before: dict[str, np.ndarray] = {}
    texts = np.array([text for text, _, _ in page], dtype=object)
    for text in {text for column in columns for text in column} & set(texts):
        own = np.sort(middles[texts == text])
        before[text] = np.searchsorted(own, places, "left")
    best = np.full(len(places), -np.inf)
    best[0] = 0.0
    came: list[np.ndarray] = []
    for column in columns:
        worth = np.zeros((len(places), len(places)))
        for text, wanted in column.items():
            if text in before:
                there = before[text][None, :] - before[text][:, None]
                worth += (FIGURE_COUNTS if text[0].isdigit() else 1.0) * np.minimum(there, wanted)
        worth[np.tril_indices(len(places))] = -np.inf  # each column ends to the right of where it begins
        total = best[:, None] + worth + bonus[None, :]
        came.append(total.argmax(axis=0))
        best = total.max(axis=0)
    if not np.isfinite(best[-1]):
        return None
    at, sides = len(places) - 1, []
    for way in reversed(came):
        at = int(way[at])
        sides.append(places[at])
    return sides[::-1][1:]

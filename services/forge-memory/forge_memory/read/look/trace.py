"""Lines that the search for drawn lines overlooked, because a scan shows them faint, broken or crooked."""

from __future__ import annotations

from typing import Any

import numpy as np

EDGE, PAPER, LEAN, AWAY, THROUGH = 0.006, 215, 0.02, 0.006, 0.7


def traced(grey: Any, left: float, right: float, y: float) -> bool:
    """A line runs through the box here, perhaps faint, broken or crooked: along one straight way most of the picture is darker than paper."""
    height, width = grey.shape
    x = np.arange(int((left + EDGE) * width), int((right - EDGE) * width))
    if len(x) < 20:
        return False
    dark = grey < PAPER
    for lean in np.linspace(-LEAN, LEAN, 9):
        ways = y * height + lean * (x - x.mean())
        for off in range(-int(AWAY * height), int(AWAY * height) + 1):
            at = np.clip((ways + off).astype(int), 1, height - 2)
            if (dark[at, x] | dark[at + 1, x]).mean() > THROUGH:
                return True
    return False

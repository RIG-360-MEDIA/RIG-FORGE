"""Numbers from scans. "1.5" read as "15" would be a dangerous mistake, so a number counts only when two different
readers say the same. If they do not, it stays in the text with a mark, and no exact figure is stored for it."""

from __future__ import annotations

import os
import re
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

UNCLEAR = " (unclear)"
PLAIN = str.maketrans("०१२३४५६७८९", "0123456789")
NUMBER = re.compile(r"\d+(?:[.,]\d+)*")


@dataclass(frozen=True)
class Line:
    text: str
    box: tuple[float, float, float, float]  # share of the page, from the top left: left, top, right, bottom
    words: tuple[tuple[str, tuple[float, float, float, float]], ...] = ()
    score: float = 0.0


def numbers(text: str) -> list[str]:
    """Every number as plain digits. A comma between groups of digits is dropped, a comma used as a point is not trusted."""
    return [re.sub(r",(?=\d{2,3}(?:\D|$))", "", n) for n in NUMBER.findall(text.translate(PLAIN))]


def mark(text: str, second: str) -> str:
    """The text with a mark behind every number that the second reader did not see."""
    seen = Counter(numbers(second))
    out, last, plain = [], 0, text.translate(PLAIN)
    for match in NUMBER.finditer(plain):
        value = numbers(match.group())[0]
        out.append(text[last:match.end()])
        last = match.end()
        if seen[value]:
            seen[value] -= 1
        else:
            out.append(UNCLEAR)
    return "".join(out) + text[last:]


def settle(first: str, second: str, third: Callable[[], str]) -> str:
    """A table cell. When two readers differ, a closer look by the first one may confirm the second, never itself."""
    if numbers(first) == numbers(second):
        return first
    closer = third()
    if numbers(closer) == numbers(second) and numbers(second):
        return closer
    # Both readings are shown, so a person sees at once what to check on the page.
    other = " ".join(second.split())
    return f"{first.strip()} or {other}{UNCLEAR}" if other and numbers(second) else first.strip() + UNCLEAR


def _card() -> dict[str, Any]:
    if os.environ.get("FORGE_OCR_DEVICE", "cpu") != "cuda":
        return {}
    import onnxruntime

    onnxruntime.preload_dlls()
    engine = "EngineConfig.onnxruntime."
    return {f"{engine}use_cuda": True, f"{engine}cuda_ep_cfg.arena_extend_strategy": "kSameAsRequested", f"{engine}cuda_ep_cfg.cudnn_conv_algo_search": "HEURISTIC"}


class PictureReader:
    """RapidOCR with its own small models. Strong on Latin letters and digits; it knows no Hindi.
    It runs on the processor; with FORGE_OCR_DEVICE=cuda on the graphics card, where that build of its engine is installed."""

    def __init__(self) -> None:
        from rapidocr import RapidOCR

        self._engine = RapidOCR(params={"Global.log_level": "error", "EngineConfig.onnxruntime.intra_op_num_threads": 2, **_card()})

    def lines(self, image: Any) -> list[Line]:
        import numpy

        found = self._engine(numpy.asarray(image.convert("RGB")), return_word_box=True)
        if found.boxes is None or found.txts is None:
            return []
        width, height = image.size

        def share(corners: Any) -> tuple[float, float, float, float]:
            xs, ys = [float(p[0]) for p in corners], [float(p[1]) for p in corners]
            return min(xs) / width, min(ys) / height, max(xs) / width, max(ys) / height

        words = found.word_results or [()] * len(found.txts)
        return [Line(text, share(corners), tuple((w, share(c)) for w, _, c in parts if w.strip()), float(score))
                for corners, text, parts, score in zip(found.boxes, found.txts, words, found.scores, strict=True)]

    def cell(self, image: Any) -> str:
        return " ".join(line.text for line in sorted(self.lines(image), key=lambda line: (round(line.box[1], 1), line.box[0])))


def is_hindi(text: str) -> bool:
    letters = sum(c.isalnum() for c in text)
    return bool(letters) and sum("\u0900" <= c <= "\u097f" for c in text) / letters > 0.1


def inside(lines: Sequence[Line], box: tuple[float, float, float, float], slack: float = 0.01) -> str:
    left, top, right, bottom = box
    return " ".join(line.text for line in lines
                    if line.box[0] < right + slack and line.box[2] > left - slack
                    and top - slack <= (line.box[1] + line.box[3]) / 2 <= bottom + slack)

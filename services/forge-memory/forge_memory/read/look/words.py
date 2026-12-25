"""The words of a page with their places. A typed page has them in the file; a scan gets them from the scan reader."""

from __future__ import annotations

import ctypes
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

Box = tuple[float, float, float, float]  # share of the page as it is shown, from the top left: left, top, right, bottom
PLAIN = str.maketrans("०१२३४५६७८९૦૧૨૩૪૫૬૭૮૯০১২৩৪৫৬৭৮৯੦੧੨੩੪੫੬੭੮੯୦୧୨୩୪୫୬୭୮୯௦௧௨௩௪௫௬௭௮௯౦౧౨౩౪౫౬౭౮౯೦೧೨೩೪೫೬೭೮೯൦൧൨൩൪൫൬൭൮൯", "0123456789" * 9)
FIGURE = re.compile(r"\d+(?:[.,]\d+)*")
PART = re.compile(r"\d+(?:[.,]\d+)*|[^\W\d_]+")
RAISED = re.compile("[\u00b2\u00b3\u00b9\u2070-\u209c\u2460-\u24ff]")
SQUARE = re.compile(r"\b(m|mt|mtr|ft|cm|mm|km)[23]\b", re.I)
LOOSE = re.compile(r"(?<=\d) (,(?= ?\d{3}(?!\d))|\.(?= ?\d)) ?")
GAP = re.compile(r"(?<![\d.,])\d{1,3}(?: \d{3})+(?![\d]|[.,]\d{3})")
WIDE = 0.28  # a gap wider than this share of the letter height parts two words


@dataclass(frozen=True)
class Word:
    text: str
    box: Box


def plain(text: str) -> str:
    """Digits of all scripts as 0 to 9, and "m\u00b2" or "m2" as "m": the small 2 is no figure."""
    text = text.translate(PLAIN).replace("\u00ad", "").replace("\u02d9", ".").replace("\u00b7", ".")
    return SQUARE.sub(lambda m: m[1], RAISED.sub("", text))


def figure(text: str) -> str:
    """One spelling for one figure: commas between groups of digits are dropped, "3.0" and "3" stay different."""
    return re.sub(r",(?=\d{2,3}(?:\D|$))", "", text)


def parts(text: str) -> list[str]:
    """Figures and words, in order and in one spelling. "1 000" is one figure."""
    whole = GAP.sub(lambda m: m[0].replace(" ", ""), LOOSE.sub(r"\1", plain(text)))
    return [figure(part) if part[0] in "0123456789" else part.lower() for part in PART.findall(whole)]


def of_page(sheet: Any) -> list[Word]:
    """The words of a typed page in the order of the file. Works for pages that are turned when shown."""
    import pypdfium2.raw as raw

    text = sheet.get_textpage()
    try:
        across, down = sheet.get_size()
        place = _shown(raw, sheet, across, down)
        out: list[Word] = []
        letters: list[str] = []
        box: Box | None = None
        last: Box = (0.0, 0.0, 0.0, 0.0)
        upright: bool | None = None

        def end() -> None:
            nonlocal box, upright
            if letters and box:
                out.append(Word("".join(letters), box))
            letters.clear()
            box = upright = None

        sides = [ctypes.c_double() for _ in range(4)]
        for n in range(raw.FPDFText_CountChars(text)):
            letter = chr(raw.FPDFText_GetUnicode(text, n) or 32)
            if letter.isspace() or letter in "\x02\ufffe\x00" or not raw.FPDFText_GetCharBox(text, n, *sides):
                end()
                continue
            left, right, low, high = (side.value for side in sides)
            here = place(left, low, right, high)
            if box and upright is None and len(letters) == 1:  # the second letter tells which way the word runs
                upright = min(here[2], last[2]) - max(here[0], last[0]) > 0.5 * min(here[2] - here[0], last[2] - last[0]) and (here[3] <= last[1] + 0.002 or here[1] >= last[3] - 0.002)
            if box and upright:
                if max(here[1] - last[3], last[1] - here[3]) > WIDE * (last[2] - last[0]) * across / down or here[0] > box[2] or here[2] < box[0]:
                    end()
            elif box and (here[0] - box[2] > WIDE * max(box[3] - box[1], here[3] - here[1]) * down / across or here[2] < box[0] or here[1] > box[3] or here[3] < box[1]):
                end()
            letters.append(letter)
            last = here
            box = here if box is None else (min(box[0], here[0]), min(box[1], here[1]), max(box[2], here[2]), max(box[3], here[3]))
        end()
        return out
    finally:
        text.close()


def _shown(raw: Any, sheet: Any, across: float, down: float) -> Any:
    """From places in the file to shares of the page as it is shown (turned and cut as the file says)."""
    big = 100_000

    def point(x: float, y: float) -> tuple[float, float]:
        a, b = ctypes.c_int(), ctypes.c_int()
        raw.FPDF_PageToDevice(sheet, 0, 0, big, big, 0, x, y, a, b)
        return a.value / big, b.value / big

    (ox, oy), (ax, ay), (bx, by) = point(0, 0), point(1000, 0), point(0, 1000)

    def place(left: float, low: float, right: float, high: float) -> Box:
        corners = [(ox + (ax - ox) * x / 1000 + (bx - ox) * y / 1000, oy + (ay - oy) * x / 1000 + (by - oy) * y / 1000) for x in (left, right) for y in (low, high)]
        return min(x for x, _ in corners), min(y for _, y in corners), max(x for x, _ in corners), max(y for _, y in corners)

    return place


def within(words: Iterable[Word], box: Box, slack: float = 0.004) -> list[Word]:
    return [w for w in words if box[0] - slack <= (w.box[0] + w.box[2]) / 2 <= box[2] + slack and box[1] - slack <= (w.box[1] + w.box[3]) / 2 <= box[3] + slack]


def hull(boxes: Sequence[Box]) -> Box:
    return min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)

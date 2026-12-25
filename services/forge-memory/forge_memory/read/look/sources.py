"""Where the words of a page come from, cheapest first: the file itself, the picture reader, and Tesseract, which knows Indian scripts.
The later ones are only asked when the earlier ones do not prove the table. What was read once is kept in a folder."""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .judge import Verdict, judge
from .old_fonts import words_of
from .seen import Seen
from .words import Word, of_page

DPI = 300
CLOSE, STRIPS, LAP = 300, 4, 0.03
FEW = 8  # a page with fewer words in its file is a scan


@dataclass
class PageWords:
    """The sources of one page. keep: folder for what the scan readers saw."""

    file: str
    page: int
    sheet: Callable[[], Any]  # opens the page of the PDF
    keep: Path
    reader: Any  # numbers.PictureReader, shared by all pages of a process
    languages: str = "hin+eng"
    typed: bool = True  # False for old Hindi fonts, whose letters in the file are not what the eye sees
    scanned: bool = False  # True for a picture of a page: words somebody laid behind it are not typed
    _got: dict[str, list[Word]] | None = None
    _picture: Any = None

    def _image(self) -> Any:
        if self._picture is None:
            self._picture = self.sheet().render(scale=DPI / 72).to_pil().convert("RGB")
        return self._picture

    def _kept(self, way: str, make: Callable[[], list[Word]]) -> list[Word]:
        name = hashlib.sha256(f"{self.file}|{self.page}|{way}".encode()).hexdigest()[:32]
        place = self.keep / name[:2] / f"{name}.json"
        if place.exists():
            return [Word(text, tuple(box)) for text, box in json.loads(place.read_text("utf-8"))]
        words = make()
        place.parent.mkdir(parents=True, exist_ok=True)
        fresh = place.with_suffix(f".{os.getpid()}")
        fresh.write_text(json.dumps([(w.text, [round(v, 5) for v in w.box]) for w in words], ensure_ascii=False), "utf-8")
        fresh.replace(place)
        return words

    def _picture_reader(self) -> list[Word]:
        return [Word(text, box) for line in self.reader.lines(self._image()) for text, box in (line.words or ((line.text, line.box),))]

    def _close(self) -> list[Word]:
        """The picture reader once more, on strips of the page drawn larger. Each word is taken from the strip in which it stands whole."""
        page = self.sheet().render(scale=CLOSE / 72).to_pil().convert("RGB")
        width, height = page.size
        out = []
        for n in range(STRIPS):
            top, bottom = max(0, int((n / STRIPS - LAP) * height)), min(height, int(((n + 1) / STRIPS + LAP) * height))
            for line in self.reader.lines(page.crop((0, top, width, bottom))):
                for text, box in line.words or ((line.text, line.box),):
                    middle = (box[1] + box[3]) / 2 * (bottom - top) + top
                    if n / STRIPS <= middle / height < (n + 1) / STRIPS:
                        out.append(Word(text, (box[0], (box[1] * (bottom - top) + top) / height, box[2], (box[3] * (bottom - top) + top) / height)))
        return out

    def _tesseract(self) -> list[Word]:
        import pytesseract

        pytesseract.pytesseract.tesseract_cmd = os.environ["FORGE_TESSERACT"]
        image = self._image()
        found = pytesseract.image_to_data(image, lang=self.languages, config=f"--psm 11 --dpi {DPI}", output_type=pytesseract.Output.DICT)
        width, height = image.size
        return [Word(text, (left / width, top / height, (left + across) / width, (top + down) / height))
                for text, left, top, across, down in zip(found["text"], found["left"], found["top"], found["width"], found["height"], strict=True) if text.strip()]

    def so_far(self) -> list[list[Word]]:
        """The sources that were asked until now."""
        return [words for words in (self._got or {}).values() if len(words) >= FEW]

    def typed_words(self) -> list[Word]:
        """What is typed in the file; nothing for a scan."""
        if self.scanned:
            return []
        next(self.ways(), None)
        words = (self._got or {}).get("file", [])
        return words if len(words) >= FEW else []

    def ways(self) -> Iterator[list[Word]]:
        self._got = self._got or {}
        for name, make in (("file", lambda: of_page(self.sheet()) if self.typed else self._kept("old font", lambda: words_of(self.file, self.page, self.sheet()))), ("picture", lambda: self._kept(f"picture {DPI}", self._picture_reader)),
                           ("tesseract", lambda: self._kept(f"tesseract {self.languages} 11 {DPI}", self._tesseract)),
                           ("close", lambda: self._kept(f"picture {CLOSE} in {STRIPS}", self._close))):
            if name not in self._got:
                self._got[name] = make()
            if len(self._got[name]) >= FEW:
                yield self._got[name]


def judged(table: Seen, page: PageWords) -> Verdict:
    seen: list[Sequence[Word]] = []
    verdict = None
    for words in page.ways():
        seen.append(words)
        verdict = judge(table, seen, typed=bool(page.typed_words()))
        if verdict.proved:
            break
    return verdict or judge(table, [[]])

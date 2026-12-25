"""A reader that is shown one table at a time, cut out of the page. Made for small models that know one order, "Table Recognition:", and answer
with a mark before each cell. It says nothing about titles and headings: it is a second pair of eyes for figures and their places."""

from __future__ import annotations

import base64
import io
import json
import re
import urllib.request
from collections.abc import Sequence
from dataclasses import dataclass, field

from .seen import Box, Seen, Sheet
from .written import rows_of

ORDER = "Table Recognition:"
MARK = re.compile(r"<(fcel|ecel|lcel|ucel|xcel|nl)>")
AROUND = 0.012  # of the page, left free around the frame
MOST_PIXELS = 1280 * 28 * 28


def table_in(answer: str, reader: str, page: int) -> Seen:
    """Raises ValueError when the answer is no whole table."""
    if re.search(r"<table", answer, re.I):
        html = re.search(r"<table.*</table>", answer, re.S | re.I)
        rows, _, group = rows_of(html[0]) if html else ((), 0, ())
        if not rows:
            raise ValueError("the table is cut off")
        return Seen(reader, page, rows, 0, group=group)
    pieces = MARK.split(answer.strip())
    if len(pieces) < 3 or pieces[0].strip():
        raise ValueError("the answer is no table")
    rows, groups = [], []
    line, numbers, fresh = [], [], 0
    for mark, text in zip(pieces[1::2], pieces[2::2], strict=True):
        if mark == "nl":
            if line:
                rows.append(tuple(line))
                groups.append(tuple(numbers))
            line, numbers = [], []
            continue
        c = len(line)
        if mark in ("lcel", "xcel") and c and (mark == "lcel" or rows and c < len(groups[-1])):
            line.append(line[-1])
            numbers.append(numbers[-1])
        elif mark == "ucel" and rows and c < len(rows[-1]):
            line.append(rows[-1][c])
            numbers.append(groups[-1][c])
        elif mark in ("fcel", "ecel"):
            line.append(" ".join(text.split()) if mark == "fcel" else "")
            numbers.append(fresh)
            fresh += 1
        else:
            raise ValueError("a merged cell without its beginning")
    if line:
        rows.append(tuple(line))
        groups.append(tuple(numbers))
    if len({len(row) for row in rows}) != 1:
        raise ValueError("the rows are not equally long")
    return Seen(reader, page, tuple(rows), 0, group=tuple(groups))


@dataclass(frozen=True)
class CutReader:
    name: str
    address: str  # ends with /v1
    model: str
    key: str = field(default="", repr=False)
    most: int = 8_000
    wait: float = 120.0

    def said(self, picture: bytes) -> str:
        shown = f"data:image/png;base64,{base64.b64encode(picture).decode()}"
        body = {"model": self.model, "temperature": 0, "max_tokens": self.most, "skip_special_tokens": False,
                "messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": shown}}, {"type": "text", "text": ORDER}]}]}
        call = urllib.request.Request(f"{self.address}/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json", "Authorization": f"Bearer {self.key}"})
        with urllib.request.urlopen(call, timeout=self.wait) as answer:
            choice = json.load(answer)["choices"][0]
        if choice.get("finish_reason") != "stop":
            raise ValueError(f"the answer was cut off ({choice.get('finish_reason')})")
        return re.sub(r"</s>\s*$", "", choice["message"]["content"] or "")

    def read(self, sheet: Sheet) -> Sequence[Seen]:
        """One table for each frame. A frame it can not read is left out: then nobody agrees, and the marks stay."""
        out = []
        for box in sheet.boxes:
            try:
                out.append(table_in(self.said(cut_out(sheet.picture, box)), self.name, sheet.page))
            except ValueError:
                continue
        return out


def cut_out(picture: bytes, box: Box) -> bytes:
    from PIL import Image

    whole = Image.open(io.BytesIO(picture)).convert("RGB")
    left, top, right, bottom = max(0, box[0] - AROUND), max(0, box[1] - AROUND), min(1, box[2] + AROUND), min(1, box[3] + AROUND)
    part = whole.crop((int(left * whole.width), int(top * whole.height), int(right * whole.width), int(bottom * whole.height)))
    if part.width * part.height > MOST_PIXELS:
        shrink = (MOST_PIXELS / (part.width * part.height)) ** 0.5
        part = part.resize((max(1, int(part.width * shrink)), max(1, int(part.height * shrink))))
    kept = io.BytesIO()
    part.save(kept, "PNG")
    return kept.getvalue()

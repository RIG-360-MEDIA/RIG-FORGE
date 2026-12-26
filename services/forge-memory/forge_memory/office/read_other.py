"""Slides, one page each with its notes, and plain text files."""

from __future__ import annotations

import codecs
import io
from collections.abc import Iterator

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

from .readers import Budget, Page, Read, Table, Unreadable, finish
from .words import is_old_font, is_rubbish, join_runs, tidy

MARKS = ((codecs.BOM_UTF8, "utf-8-sig"), (codecs.BOM_UTF32_LE, "utf-32"), (codecs.BOM_UTF32_BE, "utf-32"), (codecs.BOM_UTF16_LE, "utf-16"), (codecs.BOM_UTF16_BE, "utf-16"))


def _shapes(shapes: object, depth: int = 0) -> Iterator[object]:
    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP and depth < 8:
            yield from _shapes(shape.shapes, depth + 1)
        else:
            yield shape


def _frame(frame: object) -> str:
    return "\n".join(join_runs((run.text, is_old_font(run.font.name)) for run in paragraph.runs) for paragraph in frame.paragraphs)


def read_slides(data: bytes, budget: Budget) -> Read:
    try:
        show = Presentation(io.BytesIO(data))
    except (KeyError, ValueError, SyntaxError):
        raise Unreadable("damaged", "the file is broken") from None
    pages, tables = [], []
    for n, slide in enumerate(show.slides, 1):
        if budget.spent() or n > budget.limits.pages:
            pages.append(Page(n, "skipped"))
            continue
        lines, own, picture = [], [], False
        for shape in _shapes(slide.shapes):
            if getattr(shape, "has_table", False) and shape.has_table:
                rows = [tuple(" ".join(tidy(_frame(cell.text_frame)).split()) for cell in row.cells) for row in shape.table.rows]
                own.append((rows[0], tuple(rows[1:]) or (rows[0],)))
            elif shape.has_text_frame:
                lines.append(_frame(shape.text_frame))
            picture = picture or shape.shape_type == MSO_SHAPE_TYPE.PICTURE
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None and (notes := tidy(_frame(slide.notes_slide.notes_text_frame))):
            lines.append(f"\nNotes: {notes}")
        text = budget.take(tidy("\n".join(line for line in lines if line.strip())))
        tables += [Table(n, len(text), "", header, rows) for header, rows in own]
        pages.append(Page(n, "typed" if text or own else ("picture" if picture else "empty"), text))
    return finish(pages or [Page(1, "empty")], tables, budget)


def decode(data: bytes) -> str:
    """The letters of a text file. Never a guess that could turn one language into another."""
    for mark, code in MARKS:
        if data.startswith(mark):
            return data.decode(code, "replace")
    zeros = data[:4000].count(0)
    if zeros > len(data[:4000]) // 4:  # two bytes for each letter, without saying so
        return data.decode("utf-16-le" if data[1:4000:2].count(0) >= zeros / 2 else "utf-16-be", "replace")
    try:
        return data.decode("utf8")
    except UnicodeDecodeError:
        return data.decode("cp1252", "replace")


def read_text(data: bytes, budget: Budget) -> Read:
    most = budget.limits.page_chars
    if len(data) > 4 * most:
        budget.note("only the first part of a very long file was kept")
        data = data[: 4 * most]
        while data and data[-1] & 0xC0 == 0x80:  # not in the middle of a letter
            data = data[:-1]
        data = data[:-1]
    text = decode(data)
    if is_rubbish(text) or text.count("\x00") > 0.01 * len(text):
        raise Unreadable("damaged", "the file holds no text")
    text = budget.take(tidy(text))
    return finish([Page(1, "typed" if text else "empty", text)], [], budget)

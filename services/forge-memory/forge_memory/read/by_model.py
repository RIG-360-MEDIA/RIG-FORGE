"""Pages that the scan reader gave up on (faint typewriter pages, bad copies) are read by a model with eyes.

A model can write smooth words that are not on the page. So it reads every page twice, from two pictures of different sharpness, and a page counts only when both
say the same. A figure stays without a mark only if both say it and one of the two scan readers, which work in another way, saw it on the page too.

python -m forge_memory.read.by_model jobs <database> > jobs.jsonl
... the pages are asked elsewhere: one line for each answer with hash, page, dpi and said ...
python -m forge_memory.read.by_model take <database> <answers.jsonl>
"""

from __future__ import annotations

import argparse
import json
import os
import re
from collections.abc import Iterable, Mapping, Sequence
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

import psycopg

from ..config import Settings
from ..db import login

ASK = (
    "This is one page of an Indian law, rule or notice. Write down every printed or typed word of it, line by line from top to bottom, exactly as it stands. "
    "Hindi in Hindi letters, English in English letters, every figure exactly as printed. Do not translate, correct, complete or explain anything. "
    "Leave out handwriting, stamps, signatures and words that are struck through. Where a word or figure can not be read, write [?] in its place. "
    "Rows of a table: one line for each row, with | between the cells. An empty line between paragraphs. "
    "If nothing is printed on the page, answer only: EMPTY")
EMPTY, NOT_CLEAR = "EMPTY", "[?]"
SAME = 0.8  # share of the words on which both readings must agree
LEAST = 5  # words; a page with fewer has a number or a stamp on it and no rule
MOST_OPEN = 0.15  # share of words that may be missing in a page that is still of use
WAITING = ("SELECT r.hash, g.n FROM reading r JOIN page g ON g.reading_id = r.id AND g.how = 'not_read' WHERE r.live ORDER BY r.hash, g.n")
Pages = Mapping[tuple[str, int], Mapping[int, str]]  # paper and page: what was said at each sharpness


def words(text: str) -> list[str]:
    return re.findall(r"[^\W_]+(?:[\u0900-\u097f]+[^\W_]*)*|\[\?\]", text)


def agreed(one: str, two: str) -> float:
    return SequenceMatcher(None, words(one), words(two), autojunk=False).ratio()


def said_of(texts: Sequence[str]) -> tuple[str, float, str]:
    """(the words, how far both agree, why not). The words are those of the first reading, taken from the sharper picture."""
    if len(texts) < 2:
        return "", 0.0, "read only once"
    if any(text.strip().strip(".") == EMPTY for text in texts):
        return "", 0.0, "empty" if all(text.strip().strip(".") == EMPTY for text in texts) else "one says empty"
    first, second = texts[0].strip(), texts[1].strip()
    found = words(first)
    share = agreed(first, second)
    if len(found) < LEAST:
        return "", share, "hardly a word"
    if share < SAME:
        return "", share, "the two readings differ"
    if found.count(NOT_CLEAR) > MOST_OPEN * len(found):
        return "", share, "too much can not be read"
    return first, share, ""


def with_marks(text: str, second: str, seen: str) -> str:
    """A mark behind every figure that the second reading or the scan readers do not have."""
    from .numbers import NUMBER, PLAIN, UNCLEAR, mark, numbers

    held = mark(text, second)
    have = set(numbers(seen))
    out, last, plain = [], 0, held.translate(PLAIN)
    for match in NUMBER.finditer(plain):
        out.append(held[last:match.end()])
        last = match.end()
        if numbers(match.group())[0] not in have and not plain.startswith(UNCLEAR, last):
            out.append(UNCLEAR)
    return "".join(out) + held[last:]


def blocks_of(text: str, page: int) -> list[Any]:
    from forge_ingest.layout import TEXT, Block

    return [Block(TEXT, page, " ".join(line.split())) for line in text.splitlines() if line.strip()]


def scan_words(file: Path, page: int) -> str:
    """What the two scan readers saw. Their words were too bad to keep; a figure that they saw as well is a sign that it is there."""
    import pypdfium2 as pdfium
    from forge_ingest import pdf

    from .numbers import PictureReader
    from .scan import DPI, _tesseract, scan_program

    doc = pdfium.PdfDocument(str(file))
    try:
        image = pdf.render_gray(doc, page - 1, DPI)
    finally:
        doc.close()
    program = scan_program()
    first = _tesseract(image, "hin+eng", program)[0].text if program else ""
    return first + "\n" + "\n".join(line.text for line in PictureReader().lines(image))


def answers(lines: Iterable[str]) -> dict[tuple[str, int], dict[int, str]]:
    out: dict[tuple[str, int], dict[int, str]] = {}
    for line in lines:
        try:
            one = json.loads(line)
        except ValueError:  # the last line of a run that was cut off
            continue
        if one.get("said"):
            out.setdefault((one["hash"], one["page"]), {})[one["dpi"]] = one["said"]
    return out


def take(con: psycopg.Connection, file_hash: str, file: Path, said: Mapping[int, Sequence[str]], seen: Any = scan_words) -> str:
    """said: for each page both readings, the one of the sharper picture first."""
    from . import lost_pages
    from .cut import cut, keep_lost_text
    from .paper import Page

    waiting = {n for n, in con.execute("SELECT p.n FROM page p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND r.live AND p.how = 'not_read'", (file_hash,))}
    pages, blocks, why = [], [], []
    for n in sorted(waiting & set(said)):
        text, share, reason = said_of(said[n])
        if reason:
            why.append(f"{n}: {reason}")
            continue
        text = with_marks(text, said[n][1], seen(file, n))
        pages.append(Page(n, "scan_read", text, round(share, 3)))
        blocks.append(blocks_of(text, n))
    pieces: list[Any] = []
    for page, some in zip(pages, blocks, strict=True):  # each page by itself: pages from different places are never joined
        found, _ = keep_lost_text(cut(some), {page.n: page.text})
        pieces += [lost_pages._moved(piece, 0, len(pieces)) for piece in found]
    if pieces:
        lost_pages.put_in(con, file_hash, pages, pieces)
    return f"pages {len(waiting)} found {len(pages)} pieces {len(pieces)} left {why[:12]}"


def _pdfs() -> dict[str, Path]:
    """The PDF of every paper: the file itself, or our own print of a web page or a Word file."""
    from .vault import files_of

    folders = [os.environ["FORGE_PAPERS_DIR"], *os.environ.get("FORGE_PAPERS_MORE", "").split(":")]
    printed = Path(os.environ.get("FORGE_PRINTED_DIR") or "nowhere")
    held = {name: file for name, file in files_of([Path(one) for one in folders if one]).items() if file.suffix.lower() == ".pdf"}
    return ({file.stem: file for file in printed.glob("*.pdf")} if printed.is_dir() else {}) | held


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=("jobs", "take"))
    parser.add_argument("database")
    parser.add_argument("answers", nargs="?", type=Path)
    args = parser.parse_args()
    held = _pdfs()
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        if args.what == "jobs":
            for file_hash, page in con.execute(WAITING).fetchall():
                if file_hash in held:
                    print(json.dumps({"hash": file_hash, "page": page, "file": str(held[file_hash])}))
            return 0
        by_paper: dict[str, dict[int, list[str]]] = {}
        for (file_hash, page), said in answers(args.answers.open(encoding="utf8")).items():
            by_paper.setdefault(file_hash, {})[page] = [said[dpi] for dpi in sorted(said, reverse=True)]
        for file_hash, pages in by_paper.items():
            print(f"model {file_hash[:10]} {take(con, file_hash, held[file_hash], pages)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

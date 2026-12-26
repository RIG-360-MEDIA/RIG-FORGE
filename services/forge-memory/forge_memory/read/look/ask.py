"""Ask the reader with eyes about many pages. Two halves, because the files and the model may be on different machines:

    python -m forge_memory.read.look.ask give jobs.jsonl answers.jsonl   # beside the files: the pages still to ask, as pictures on the output
    python -m forge_memory.read.look.ask ask                             # beside the model: pictures in, answers out
    give ... | ask >> answers.jsonl

The model's address, name and key come from FORGE_EYES_ADDRESS, FORGE_EYES_MODEL and FORGE_EYES_KEY; pictures are never written to a disk.
A page on which the model writes without end is asked once more, drawn at another size; everything else stays the same."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import queue
import sys
import threading
from collections.abc import Iterable, Iterator
from http.client import HTTPException
from pathlib import Path
from typing import Any, TextIO

from .model import ModelReader
from .seen import Sheet
from .written import ASK

DPI, AGAIN = 170, 150
LAST = 120  # only for pages on which the larger pictures were cut off; what comes of it is never called good
LARGEST = 3000  # pixels of the longer side
AT_ONCE = 5
PROMPT = "ask1-" + hashlib.sha256(ASK.encode()).hexdigest()[:8]


def lines_of(path: Path) -> Iterator[dict[str, Any]]:
    if not path.exists():
        return
    with path.open(encoding="utf-8") as lines:
        for line in lines:
            try:
                yield json.loads(line)
            except ValueError:  # the last line of a run that was stopped
                continue


def to_ask(jobs: Iterable[dict[str, Any]], answers: Iterable[dict[str, Any]]) -> Iterator[tuple[str, int, int]]:
    """File, page and size of each page that has no answer yet."""
    done, cut = set(), {}
    for one in answers:
        page = one["file"], one["page"]
        if one.get("said"):
            done.add(page)
        elif "cut off" in one.get("err", ""):
            cut.setdefault(page, set()).add(one.get("dpi", DPI))
    for job in jobs:
        page = job["file"], job["a"]
        size = next((dpi for dpi in (DPI, AGAIN, LAST) if dpi not in cut.get(page, ())), None)
        if page not in done and size:
            yield *page, size
        done.add(page)


def give(jobs: Path, answers: Path, out: TextIO) -> None:
    import pypdfium2

    name, paper = "", None
    for file, page, dpi in to_ask(lines_of(jobs), lines_of(answers)):
        try:
            if file != name:
                name, paper = file, pypdfium2.PdfDocument(file)
            picture = paper[page - 1].render(scale=dpi / 72).to_pil().convert("RGB")
        except (OSError, IndexError, pypdfium2.PdfiumError) as error:
            print(f"page {page} can not be drawn: {type(error).__name__}", file=sys.stderr)
            continue
        if max(picture.size) > LARGEST:
            picture.thumbnail((LARGEST, LARGEST))
        kept = io.BytesIO()
        picture.save(kept, "JPEG", quality=88)
        print(json.dumps({"file": file, "page": page, "dpi": dpi, "pic": base64.b64encode(kept.getvalue()).decode()}), file=out, flush=True)


def ask(reader: ModelReader, pages: Iterable[str], out: TextIO, at_once: int = AT_ONCE) -> dict[str, int]:
    waiting: queue.Queue[str | None] = queue.Queue(at_once + 1)
    lock, count = threading.Lock(), {"asked": 0, "failed": 0}

    def work() -> None:
        while (line := waiting.get()) is not None:
            page = json.loads(line)
            picture = base64.b64decode(page.pop("pic"))
            answer = page | {"model": reader.model, "prompt": PROMPT, "effort": reader.effort}
            try:
                answer["said"], answer["use"] = reader.said(Sheet(page["file"], page["page"], picture))
            except (ValueError, OSError, KeyError, HTTPException) as error:  # the next run asks again
                answer["err"] = f"{type(error).__name__} {error}"[:200]
            with lock:
                print(json.dumps(answer, ensure_ascii=False), file=out, flush=True)
                count["asked"] += 1
                count["failed"] += "err" in answer
    workers = [threading.Thread(target=work) for _ in range(at_once)]
    for one in workers:
        one.start()
    for line in pages:
        waiting.put(line)
    for _ in workers:
        waiting.put(None)
    for one in workers:
        one.join()
    return count


def main() -> None:
    if sys.argv[1:2] == ["give"] and len(sys.argv) == 4:
        give(Path(sys.argv[2]), Path(sys.argv[3]), sys.stdout)
    elif sys.argv[1:] == ["ask"]:
        reader = ModelReader("picture model", os.environ["FORGE_EYES_ADDRESS"], os.environ["FORGE_EYES_MODEL"], os.environ.get("FORGE_EYES_KEY", ""))
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
        print(ask(reader, sys.stdin, sys.stdout), file=sys.stderr)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()

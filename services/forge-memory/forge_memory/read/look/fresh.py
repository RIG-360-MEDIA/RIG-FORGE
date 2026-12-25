"""The words of one page, read in a process of their own.

The PDF library measures the letters of a font that is not in the file with a font of its own, and the state of that font depends on what the process has read and drawn before.
In a long run the same page then has other words, and a table another verdict. A fresh process always sees the same.

    python -m forge_memory.read.look.fresh <file> <page> typed | old"""

from __future__ import annotations

import json
import os
import subprocess
import sys

from .words import Word, of_page

LONGEST = 180  # seconds


def fresh_words(file: str, page: int, *, typed: bool = True) -> list[Word]:
    paths = os.pathsep.join(path for path in sys.path if path)
    done = subprocess.run([sys.executable, "-m", __name__, file, str(page), "typed" if typed else "old"], capture_output=True, timeout=LONGEST, check=False,
                          env={**os.environ, "PYTHONPATH": paths, "PYTHONIOENCODING": "utf-8"})
    if done.returncode:
        raise ValueError(f"the words of page {page} can not be read: {done.stderr.decode('utf-8', 'replace').strip()[-300:]}")
    return [Word(text, tuple(box)) for text, box in json.loads(done.stdout.decode("utf-8"))]


def main(file: str, page: str, way: str) -> None:
    import pypdfium2

    doc = pypdfium2.PdfDocument(file)
    try:
        sheet = doc[int(page) - 1]
        if way == "old":
            from .old_fonts import words_of

            words = words_of(file, int(page), sheet)
        else:
            words = of_page(sheet)
    finally:
        doc.close()
    print(json.dumps([(word.text, [round(side, 5) for side in word.box]) for word in words], ensure_ascii=False))


if __name__ == "__main__":
    main(*sys.argv[1:])

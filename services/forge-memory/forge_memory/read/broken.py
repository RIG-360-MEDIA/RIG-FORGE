"""Typed text that a broken font turned into nonsense, found in what is already stored and marked beside it.

    python -m forge_memory.read.broken <database> [--list pages.tsv] [--dry-run]

Two signs, both counted per piece over its words with letters of an Indian or Arabic script:
  false figures: a word mixes two scripts, or a digit sign of one script stands inside a word of another;
  broken words: a Kannada word holds the same bare consonant twice in a row, which the language hardly ever does.
Run it again at any time: it marks what is broken now and takes back marks that no longer hold. Nothing is removed."""

from __future__ import annotations

import argparse
import re
import unicodedata
from collections.abc import Sequence
from pathlib import Path

import psycopg

from ..config import Settings
from ..db import login

WAY = "broken-font-1"
FALSE_FIGURES, BROKEN_WORDS, NONE = "false figures", "broken words", "none"
FEW, SHARE = 5, 0.1  # one odd word in a good page is a misprint or a formula, not a broken font
LONG = 20  # words a piece needs before doubled consonants say anything
_WORD = re.compile(r"[^\s.,;:()\[\]{}|/\\\-–—\"'“”‘’।॥]+")
_DOUBLED = re.compile(r"([\u0c95-\u0cb9])\1")
_SCRIPTS = ("DEVANAGARI", "BENGALI", "GURMUKHI", "GUJARATI", "ORIYA", "TAMIL", "TELUGU", "KANNADA", "MALAYALAM", "SINHALA", "ARABIC", "SYRIAC")


def _script(char: str) -> str:
    """The script of a letter, a sign or a digit; empty for everything that several scripts share."""
    name = unicodedata.name(char, "?").split(" ")[0]
    return name if name in _SCRIPTS else ""


def judge(text: str) -> str:
    """Which of the two signs this text shows, or 'none'."""
    words = bad = doubled = 0
    for word in _WORD.findall(text):
        letters = [_script(c) if unicodedata.category(c)[0] in "LM" else "" for c in word]
        if not any(letters):
            continue
        words += 1
        mixed = len({s for s in letters if s}) > 1
        stray = any(unicodedata.category(c) == "Nd" and not c.isascii() and _script(c)
                    and any(n and n != _script(c) for n in letters[max(0, i - 1):i] + letters[i + 1:i + 2])
                    for i, c in enumerate(word))
        bad += mixed or stray
        doubled += bool(_DOUBLED.search(word))
    if bad >= FEW and bad >= SHARE * words:
        return FALSE_FIGURES
    if words >= LONG and doubled >= SHARE * words:
        return BROKEN_WORDS
    return NONE


def mark(con: psycopg.Connection, *, write: bool = True) -> list[tuple[int, str, str, tuple[int, ...]]]:
    """Looks at every piece that stands on a typed page of a live reading. Returns the broken ones: piece, kind, paper, pages."""
    found: list[tuple[int, str, str, tuple[int, ...]]] = []
    rows = con.execute(
        "SELECT p.id, r.hash, p.heading, p.body, array_agg(DISTINCT w.page ORDER BY w.page) FROM piece p "
        "JOIN reading r ON r.id = p.reading_id AND r.live JOIN piece_place w ON w.piece_id = p.id "
        "JOIN page g ON g.reading_id = r.id AND g.n = w.page WHERE g.how = 'text' GROUP BY p.id, r.hash ORDER BY r.hash, p.seq")
    for piece, paper, heading, body, pages in rows:
        kind = judge(f"{heading or ''}\n{body or ''}")
        if kind != NONE:
            found.append((piece, kind, paper, tuple(pages)))
    if write:
        with con.transaction(), con.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO broken_text (piece_id, kind, way) VALUES (%s, %s, %s) "
                "ON CONFLICT (piece_id) DO UPDATE SET kind = excluded.kind, way = excluded.way, at = now() WHERE broken_text.kind <> excluded.kind",
                [(piece, kind, WAY) for piece, kind, _, _ in found])
            cursor.execute("UPDATE broken_text SET kind = %s, way = %s, at = now() WHERE kind <> %s AND NOT piece_id = ANY (%s)",
                           (NONE, WAY, NONE, [piece for piece, *_ in found]))
    return found


def picture_list(found: Sequence[tuple[int, str, str, tuple[int, ...]]]) -> list[tuple[str, int, str]]:
    """Every page that must be read from its picture: paper, page, why. False figures weigh more than broken words."""
    pages: dict[tuple[str, int], str] = {}
    for _, kind, paper, numbers in found:
        for number in numbers:
            if pages.get((paper, number)) != FALSE_FIGURES:
                pages[(paper, number)] = kind
    return [(paper, number, kind) for (paper, number), kind in sorted(pages.items())]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("--list", type=Path, help="write the pages to read from their pictures")
    parser.add_argument("--dry-run", action="store_true", help="count only, write no mark")
    args = parser.parse_args(argv)
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        found = mark(con, write=not args.dry_run)
    pages = picture_list(found)
    if args.list:
        args.list.write_text("".join(f"{paper}\t{page}\t{why}\n" for paper, page, why in pages), encoding="utf8")
    for kind in (FALSE_FIGURES, BROKEN_WORDS):
        print(f"{kind}: {sum(k == kind for _, k, _, _ in found)} pieces, {len({p for _, k, p, _ in found if k == kind})} papers, "
              f"{sum(why == kind for _, _, why in pages)} pages")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

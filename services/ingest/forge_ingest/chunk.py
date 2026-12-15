"""Structure-aware chunks (gap C5).

- Text: chunks follow the clause path (chapter > 3.2 > 3.2.4 Setbacks) and
  never mix two clauses; long clauses split at sentence or word ends, never
  inside a grapheme cluster (gap E4 rules of lib/rag/chunk.ts and nas_indexer
  chunk_text: NFC, no cut before a combining mark or after a virama/ZWJ/ZWNJ).
- Tables: one chunk per body row with its column headers ("Plot area: >150
  to 300; Front: 3; ..."), plus the whole table as Markdown in pieces of at
  most TABLE_CHARS with the header repeated (R04: rows plus whole table gave
  the best P@1).
- Every chunk carries a short metadata prefix (state | authority | document
  | clause), embedded with the text and stored separately in the payload.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

import regex

from . import tables as T
from .layout import CAPTION, FOOTNOTE, HEADING, LIST, TABLE, TEXT, Block

TARGET_CHARS, OVERLAP_CHARS, TABLE_CHARS = 1200, 150, 2000
MIN_TEXT_LETTERS = 20
CHUNKER_NAME = "struct"
CHUNKER_VERSION = "struct v1 (clause paths, 1200/150, table rows + headers, prefix)"

_JOINERS = {"\u094d", "\u200d", "\u200c"}
_GRAPHEME = regex.compile(r"\X")
_INVISIBLE = re.compile("[\u200b\u00ad\U000E0000-\U000E007F]")
_CLAUSE = re.compile(
    r"^\s*(?:(?:clause|section|rule|regulation|bye-?law|para(?:graph)?|नियम|खण्ड|खंड|धारा|उपविधि)\s*)?"
    r"(\d{1,3}(?:\.\d{1,3}){0,6})\s*[.):-]?\s+(\S.{0,200})$",
    re.I | re.S,
)
_COLNUM = re.compile(r"^\(?\d{1,2}\)?$")
_CHAPTER = re.compile(r"^\s*(chapter|part|schedule|appendix|annex(?:ure)?|अध्याय|भाग|अनुसूची|परिशिष्ट)\b", re.I)


def normalise(text: str) -> str:
    """NFC; zero-width space, soft hyphen and Unicode tag characters removed
    (R02 2.1); ZWJ/ZWNJ kept (they change Indic rendering)."""
    return _INVISIBLE.sub("", unicodedata.normalize("NFC", text or ""))


def boundary_at_or_before(s: str, idx: int) -> int:
    """Largest grapheme boundary <= idx that does not follow a virama or joiner."""
    if idx <= 0:
        return 0
    if idx >= len(s):
        return len(s)
    lo = max(0, idx - 32)
    best = lo
    for m in _GRAPHEME.finditer(s, lo, min(len(s), idx + 32)):
        if m.start() > idx:
            break
        best = m.start()
    while best > 0 and (s[best - 1] in _JOINERS or unicodedata.category(s[best])[0] == "M"):
        best -= 1
    return best


def _cut(s: str, start: int, target: int) -> int:
    """End of a piece starting at `start`: the last sentence end, else word
    end, in the last 40% of the window; else a grapheme boundary."""
    hard = start + target
    if hard >= len(s):
        return len(s)
    window = s[start + int(target * 0.6): hard]
    for rx in (r"[.।?!;]\s", r"\n", r"\s"):
        ends = [m.end() for m in re.finditer(rx, window)]
        if ends:
            return boundary_at_or_before(s, start + int(target * 0.6) + ends[-1])
    end = boundary_at_or_before(s, hard)
    return end if end > start else hard


def split_long(text: str, target: int = TARGET_CHARS, overlap: int = OVERLAP_CHARS) -> list:
    target = max(1, int(target))
    overlap = min(max(0, int(overlap)), target - 1)
    if len(text) <= target:
        return [text]
    out, i = [], 0
    while i < len(text):
        end = _cut(text, i, target)
        out.append(text[i:end].strip())
        if end >= len(text):
            break
        nxt = boundary_at_or_before(text, end - overlap)
        # start the overlap at a word start
        sp = text.find(" ", nxt, end)
        nxt = sp + 1 if 0 <= sp < end - 1 else nxt
        i = nxt if nxt > i else end
    return [p for p in out if p]


def letter_count(text: str) -> int:
    return sum(1 for ch in text if unicodedata.category(ch)[0] in ("L", "M"))


@dataclass
class Chunk:
    index: int
    kind: str  # text | table_row | table
    text: str
    prefix: str
    page: int
    page_end: int
    clause_path: list = field(default_factory=list)
    table_id: str = ""
    row_index: int = -1
    row_text: str = ""

    @property
    def embed_text(self) -> str:
        return f"{self.prefix}\n{self.text}" if self.prefix else self.text


def _short(s: str, n: int) -> str:
    s = " ".join((s or "").split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def make_prefix(meta: dict, path: list) -> str:
    parts = [meta.get("state"), meta.get("authority"), _short(meta.get("title") or "", 70)]
    if path:
        parts.append(" > ".join(_short(p, 50) for p in path[-3:]))
    return "[" + " | ".join(p for p in parts if p) + "]" if any(parts) else ""


class _Path:
    def __init__(self):
        self.stack: list = []  # (depth, label)

    def push(self, depth: int, label: str):
        while self.stack and self.stack[-1][0] >= depth:
            self.stack.pop()
        self.stack.append((depth, _short(label, 80)))

    def labels(self) -> list:
        return [l for _, l in self.stack]


def _heading_depth(text: str) -> int:
    if _CHAPTER.match(text):
        return 1
    m = _CLAUSE.match(text)
    if m:
        return m.group(1).count(".") + 2
    return 9


def _header_for(table) -> tuple:
    """(header rows, body rows); a table with no flagged header uses its first
    row as the header when that row is mostly words, not numbers."""
    if table.header_rows or len(table.rows) < 2:
        return table.header, table.body
    first = " ".join(table.rows[0])
    letters = sum(1 for ch in first if ch.isalpha())
    digits = sum(1 for ch in first if ch.isdigit())
    if letters >= 3 and letters > 2 * digits:
        return table.rows[:1], table.rows[1:]
    return [], table.rows


def chunk_blocks(blocks: list, meta: dict, min_letters: int = MIN_TEXT_LETTERS) -> list:
    chunks: list = []
    path = _Path()
    buf: list = []  # (page, text)

    def emit(kind, text, page, page_end, **kw):
        text = normalise(text).strip()
        if not text:
            return
        chunks.append(Chunk(len(chunks), kind, text, normalise(make_prefix(meta, path.labels())), page, page_end, path.labels(), **kw))

    def flush():
        if not buf:
            return
        body = "\n\n".join(t for _, t in buf)
        first, last = buf[0][0], buf[-1][0]
        buf.clear()
        for piece in split_long(normalise(body)):
            if letter_count(piece) >= min_letters:
                emit("text", piece, first, last)

    n_tables = 0
    for b in blocks:
        if b.kind == HEADING:
            flush()
            path.push(_heading_depth(b.text), b.text)
            continue
        if b.kind == TABLE:
            flush()
            n_tables += 1
            _table_chunks(b.table, f"t{n_tables}", emit)
            continue
        if b.kind in (TEXT, LIST, CAPTION, FOOTNOTE):
            m = _CLAUSE.match(b.text)
            if b.kind == TEXT and m and m.group(1).count(".") >= 1:
                flush()
                path.push(m.group(1).count(".") + 2, f"{m.group(1)} {' '.join(m.group(2).split()[:8])}")
            if buf and sum(len(t) for _, t in buf) + len(b.text) > TARGET_CHARS:
                flush()
            buf.append((b.page, b.text))
    flush()
    return chunks


def _table_chunks(table, table_id: str, emit):
    header, body = _header_for(table)
    for r, row in enumerate(body):
        if not any(c.strip() for c in row) or all(_COLNUM.match(c) for c in row if c.strip()):
            # empty, or the "(1) (2) (3)" column-number row under a header
            continue
        line = T.verbalise_row(header, row) if header else "; ".join(c for c in row if c.strip())
        if table.caption:
            line = f"{_short(table.caption, 100)}: {line}"
        emit("table_row", line, table.page_start, table.page_end, table_id=table_id, row_index=r,
             row_text=normalise(" ".join(c for c in row if c.strip())))
    # whole table, in pieces with the header repeated
    piece: list = []
    size = 0
    for row in body:
        rl = sum(len(c) + 3 for c in row)
        if piece and size + rl > TABLE_CHARS:
            emit("table", (table.caption + "\n" if table.caption else "") + T.markdown(table, piece, header), table.page_start, table.page_end, table_id=table_id)
            piece, size = [], 0
        piece.append(row)
        size += rl
    if piece:
        emit("table", (table.caption + "\n" if table.caption else "") + T.markdown(table, piece, header), table.page_start, table.page_end, table_id=table_id)

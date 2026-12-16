"""Struct index v2 units (plan P2 S2.06; RC-S1, MC-04/05/06/09, gap E7).

Behind FORGE_STRUCT_V2=1 (off: the struct v1 chunker in chunk.py, unchanged).
Struct v2 needs FORGE_INGEST_PROJECTION=1: its payloads, and its context
prefix, come only from the registry projection (one writer, S2.04).

What changes against v1:
- clause paths from the numbering grammar (clause.py): never empty
  (page/para fallback), no bare-number leaf when text follows, ancestors
  reset at chapters and when the numbering moves on (ST2.06.01);
- no prefix from raw extracted titles: the chunker leaves it empty and
  apply_prefixes() takes the projection's contextPrefix, built from approved
  registry fields; a garbled prefix stops the file (ST2.06.02);
- lang and script per unit (ST2.06.02; script ratio, see projection.lang_of);
- table rows always "Header: value": a continuation that could not be
  stitched carries the header of the table just before it with the same
  columns; every row's parentId is its whole-table point; a table that fails
  validation is indexed with quality "review" and listed for the review
  queue (ST2.06.03);
- short sibling units (under MIN_EMBED_CHARS) of one parent clause share a
  parent: each stays its own point (the retrieval key) but is embedded with
  the parent's text, up to PARENT_MAX_CHARS, never across parents (ST2.06.04);
- page and pageEnd on every unit (page anchors for page-link citations, S5.11).
"""
from __future__ import annotations

import os
from collections import Counter
from dataclasses import dataclass, field

from . import clause as K
from . import garble
from . import tables as T
from .chunk import MIN_TEXT_LETTERS, TABLE_CHARS, TARGET_CHARS, Chunk, _COLNUM, _header_for, _short, letter_count, normalise, split_long
from .layout import CAPTION, FOOTNOTE, HEADING, LIST, TABLE, TEXT
from .projection import lang_of

CHUNKER_NAME = "struct2"
CHUNKER_VERSION = "struct v2 (clause grammar, page anchors, table headers + parents, parent-child under 300, projection prefix)"
MIN_EMBED_CHARS = 300
PARENT_MAX_CHARS = 800
REVIEW = "review"


class GarbledPrefixError(RuntimeError):
    pass


class NoTextError(RuntimeError):
    """A file with no indexable text: listed with its reason, not indexed (gap E6)."""


def require_units(units: list, pages: list):
    """0 units is a build failure that names why (page routes), before the projection is asked."""
    if units:
        return
    routes = Counter((p or {}).get("r") for p in pages or [])
    detail = ", ".join(f"{r}: {n}" for r, n in sorted(routes.items(), key=lambda x: (-x[1], str(x[0]))))
    raise NoTextError(f"0 units: {len(pages or [])} pages ({detail})")


def enabled() -> bool:
    return os.environ.get("FORGE_STRUCT_V2", "0").strip() == "1"


def embed_prefix() -> bool:
    """E2 (S1.01) decides whether prefixes are embedded; stored either way."""
    return os.environ.get("FORGE_EMBED_PREFIX", "1").strip() != "0"


@dataclass
class Unit(Chunk):
    parent_id: str = ""
    lang: str = ""
    script: str = ""
    quality: str | None = None
    embed_body: str = ""  # the parent's text, for a short unit in a group
    header_less: bool = False
    clause_id: str = ""

    @property
    def embed_text(self) -> str:
        body = self.embed_body or self.text
        return f"{self.prefix}\n{body}" if self.prefix and embed_prefix() else body


@dataclass
class StructResult:
    units: list
    tables: list = field(default_factory=list)  # {table_id, page, page_end, issues, text}


def chunk_blocks(blocks: list) -> StructResult:
    units: list = []
    tables_out: list = []
    stack = K.ClauseStack()
    buf: list = []  # (page, para, text)
    para_on_page: Counter = Counter()
    prev_tables: list = []  # Table objects seen, for header carry
    n_tables = 0

    def path_for(page: int, para: int) -> list:
        return stack.path() or K.fallback_path(page, para)

    def emit(kind, text, page, page_end, path, **kw):
        text = normalise(text).strip()
        if not text:
            return None
        lang, script = lang_of(text)
        u = Unit(len(units), kind, text, "", max(1, int(page or 1)), max(int(page or 1), int(page_end or page or 1)), list(path),
                 lang=lang, script=script, clause_id=stack.ids(), **kw)
        units.append(u)
        return u

    def flush():
        if not buf:
            return
        body = "\n\n".join(t for _, _, t in buf)
        first, para, last = buf[0][0], buf[0][1], buf[-1][0]
        buf.clear()
        path = path_for(first, para)
        for piece in split_long(normalise(body)):
            if letter_count(piece) >= MIN_TEXT_LETTERS:
                emit("text", piece, first, last, path)

    for b in blocks:
        para_on_page[b.page] += 1
        para = para_on_page[b.page]
        if b.kind == HEADING:
            flush()
            m = K.parse_marker(b.text)
            if m is not None:
                stack.push(m)
            else:
                stack.push_heading(b.text)
            continue
        if b.kind == TABLE:
            flush()
            n_tables += 1
            tables_out.append(_table_units(b.table, f"t{n_tables}", prev_tables, emit, path_for(b.table.page_start, para)))
            prev_tables.append(b.table)
            continue
        if b.kind in (TEXT, LIST, CAPTION, FOOTNOTE):
            m = K.parse_marker(b.text) if b.kind in (TEXT, LIST) else None
            if m is not None and (m.kind in ("paren_num", "alpha", "roman") or (m.kind == "number" and "." in m.key)):
                flush()
                stack.push(m)
            elif b.kind in (TEXT, LIST) and stack.title_pending():
                stack.set_title(b.text)
            if buf and sum(len(t) for _, _, t in buf) + len(b.text) > TARGET_CHARS:
                flush()
            buf.append((b.page, para, b.text))
    flush()
    _group_short(units)
    return StructResult(units, tables_out)


def _carried_header(table, prev_tables: list) -> list:
    """The header of the table just before, when this one is its unstitched
    continuation: same columns, same or next page."""
    if not prev_tables:
        return []
    p = prev_tables[-1]
    if p.ncols == table.ncols and p.header_rows and 0 <= table.page_start - p.page_end <= 1:
        return p.header
    return []


def _table_units(table, table_id: str, prev_tables: list, emit, path: list) -> dict:
    header, body = _header_for(table)
    carried = False
    if not header:
        header = _carried_header(table, prev_tables)
        carried = bool(header)
    issues = list(table.issues) + T.validate_struct(table, header, body)
    if not header:
        issues.append("header_missing: no header row found or carried")
    quality = REVIEW if issues else None
    texts = []
    for r, row in enumerate(body):
        if not any(c.strip() for c in row) or all(_COLNUM.match(c) for c in row if c.strip()):
            continue
        line = T.verbalise_row(header, row) if header else "; ".join(c for c in row if c.strip())
        if table.caption:
            line = f"{_short(table.caption, 100)}: {line}"
        texts.append(line)
        emit("table_row", line, table.page_start, table.page_end, path, table_id=table_id, row_index=r,
             row_text=normalise(" ".join(c for c in row if c.strip())), parent_id=table_id, quality=quality, header_less=not header)
    piece: list = []
    size = 0

    def whole(rows):
        emit("table", (table.caption + "\n" if table.caption else "") + T.markdown(table, rows, header), table.page_start, table.page_end, path,
             table_id=table_id, quality=quality, header_less=not header)

    for row in body:
        rl = sum(len(c) + 3 for c in row)
        if piece and size + rl > TABLE_CHARS:
            whole(piece)
            piece, size = [], 0
        piece.append(row)
        size += rl
    if piece:
        whole(piece)
    return {"table_id": table_id, "page": table.page_start, "page_end": table.page_end, "issues": issues,
            "header_carried": carried, "text": "\n".join(texts)}


def _parent_key(u: Unit) -> tuple:
    if u.clause_path and not u.clause_path[0].startswith("page:"):
        return tuple(u.clause_path[:-1]) + ("#",)
    return ("page", u.page)


def _group_short(units: list):
    """Short sibling text units share one parent text for embedding."""
    groups = 0
    run: list = []

    def close():
        nonlocal groups
        if len(run) >= 2:
            groups += 1
            joined = "\n".join(u.text for u in run)
            for u in run:
                u.parent_id, u.embed_body = f"g{groups}", joined
        run.clear()

    for u in units:
        short = u.kind == "text" and len(u.text) < MIN_EMBED_CHARS
        if short and run and _parent_key(run[0]) == _parent_key(u) and sum(len(x.text) + 1 for x in run) + len(u.text) <= PARENT_MAX_CHARS:
            run.append(u)
            continue
        close()
        if short:
            run.append(u)
    close()


def apply_prefixes(units: list, payloads: list):
    """The projection's contextPrefix (approved registry fields only) on each
    unit; a garbled one is a build failure (garbled prefixes: 0%)."""
    if len(payloads) != len(units):
        raise RuntimeError(f"{len(payloads)} payloads for {len(units)} units")
    for u, p in zip(units, payloads):
        prefix = (p or {}).get("contextPrefix") or ""
        if garble.garbled(prefix):
            raise GarbledPrefixError(f"unit {u.index}: garbled context prefix")
        u.prefix = prefix


def stats(units: list, tables: list) -> dict:
    rows = [u for u in units if u.kind == "table_row"]
    text = [u for u in units if u.kind == "text"]
    leaves = [u.clause_path[-1] if u.clause_path else "" for u in units]
    return {
        "units": len(units), "text_units": len(text), "table_rows": len(rows),
        "clause_empty": sum(1 for u in units if not u.clause_path),
        "clause_bare": sum(1 for l in leaves if l and K.is_bare(l)),
        "clause_fallback": sum(1 for l in leaves if l.startswith("page:")),
        "short_text_units": sum(1 for u in text if len(u.text) < MIN_EMBED_CHARS),
        "grouped_units": sum(1 for u in text if u.parent_id),
        "header_less_rows": sum(1 for u in rows if u.header_less),
        "tables": len(tables), "tables_review": sum(1 for t in tables if t["issues"]),
        "tables_header_carried": sum(1 for t in tables if t.get("header_carried")),
        "garbled_prefixes": garble.count(u.prefix for u in units),
        "garbled_clause_units": sum(1 for u in units if any(garble.garbled(c) for c in u.clause_path)),
        "langs": dict(Counter(u.lang for u in units)),
    }


def sum_stats(items) -> dict:
    """Build-wide totals of per-file stats (build-report clause stats)."""
    tot: Counter = Counter()
    langs: Counter = Counter()
    for s in items:
        if not s:
            continue
        for k, v in s.items():
            if k == "langs":
                langs.update(v)
            elif isinstance(v, (int, float)):
                tot[k] += v
    out = dict(tot)
    out["langs"] = dict(langs)
    units, rows = max(1, tot["units"]), max(1, tot["table_rows"])
    out["clause_bare_share"] = round(tot["clause_bare"] / units, 4)
    out["header_less_share"] = round(tot["header_less_rows"] / rows, 4)
    out["short_text_share"] = round(tot["short_text_units"] / max(1, tot["text_units"]), 4)
    return out

"""NAS reading profile (plan P6 S6.04, ST6.04.01-02).

One pipeline for both corpora (gap E1): NAS PDFs go through the same triage,
conversion, OCR, Docling layout and structure-aware chunker as the bylaws
(pipeline.process_pdf -> chunk.chunk_blocks); this module turns the chunks
into NAS units with what the NAS index lacks today (MC-06):
  page, page_end, bbox, kind (text | table | table_row | drawing_record |
  sheet_row), lang, script, quality (the worst page_quality status of its
  pages), parent_id, and a small clean prefix from metadata fields (file
  title, project, doc type, section path; never an LLM summary).
DOCX: text through the vendored connector reader docx_clean (hidden text,
tracked-change ghosts, comments and field codes removed, gap E9); a file
that hid anything is quality=review. Units shorter than MIN_UNIT_CHARS are
merged into a neighbour (the bylaws struct index had 60.8% of chunks under
300 characters), never dropped; table rows, and the whole-table parent of a
small table, are exempt (a row is a unit; rows need their parent).
Splits never cut a Devanagari grapheme cluster (gap E4; chunk.split_long).
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, replace

from . import chunk as C
from . import layout
from .vendor import docx_clean

MIN_UNIT_CHARS = 80
KINDS = ("text", "table", "table_row", "drawing_record", "sheet_row")
_DEVA = re.compile(r"[ऀ-ॿ]")
_LATIN = re.compile(r"[A-Za-z]")
_GENERIC_FOLDERS = re.compile(r"^(drawings?|dwg|pdfs?|scans?|reports?|letters?|docs?|documents?|final|old|new|misc|\d{2,4}|"
                              r"trijya projects|projects?|backup|copy|working|submission|r\d+)$", re.I)


@dataclass(frozen=True)
class Unit:
    unit_id: str
    kind: str
    text: str
    page: int | None
    page_end: int | None
    bbox: tuple | None
    lang: str | None
    script: str
    quality: str  # ok | review | pending
    parent_id: str
    prefix: str


def nfc(text: str) -> str:
    return C.normalise(text)


def split_text(text: str, target: int = C.TARGET_CHARS) -> list:
    """Grapheme-safe pieces of at most about `target` characters (NFC)."""
    return C.split_long(nfc(text), target=target, overlap=min(C.OVERLAP_CHARS, target // 4))


def script_of(text: str) -> str:
    d, l = len(_DEVA.findall(text or "")), len(_LATIN.findall(text or ""))
    if d + l == 0:
        return "none"
    if d / (d + l) >= 0.8:
        return "Deva"
    if l / (d + l) >= 0.8:
        return "Latn"
    return "mixed"


def lang_of(text: str) -> str | None:
    d, l = len(_DEVA.findall(text or "")), len(_LATIN.findall(text or ""))
    if d + l < 10:
        return None
    return "hi" if d >= l else "en"


def project_hint(path: str) -> str:
    """The deepest folder name that is not a generic one ("Drawings", "2019")."""
    parts = [p for p in re.split(r"[\\/]", path or "") if p][:-1]
    for p in reversed(parts):
        if not _GENERIC_FOLDERS.match(p.strip()):
            return p.strip()
    return ""


def nas_prefix(meta: dict, section: list) -> str:
    title = meta.get("title") or re.split(r"[\\/]", meta.get("path") or "")[-1].rsplit(".", 1)[0]
    parts = [C._short(title, 70), meta.get("project") or project_hint(meta.get("path", "")), meta.get("doc_type")]
    if section:
        parts.append(" > ".join(C._short(s, 50) for s in section[-3:]))
    return nfc("[" + " | ".join(p for p in parts if p) + "]")


def _uid(meta: dict, *parts) -> str:
    return hashlib.sha256(":".join([meta.get("docId") or meta.get("path", "")] + [str(p) for p in parts]).encode()).hexdigest()[:24]


def _worst(page_status: dict, first, last) -> str:
    if first is None:
        return "ok"
    seen = {page_status.get(p, "ok") for p in range(first, (last or first) + 1)}
    return "review" if "review" in seen else "pending" if "pending" in seen else "ok"


def _merge_small(units: list) -> list:
    """Units under MIN_UNIT_CHARS (not table rows) join the next text unit,
    or the previous one at the end; a document that is all short text
    becomes one unit."""
    out: list = []
    carry: Unit | None = None
    for u in units:
        if u.kind != "text":
            out.append(u)
            continue
        if carry is not None:
            u = replace(u, text=carry.text + "\n\n" + u.text, page=_min(carry.page, u.page),
                        quality="review" if "review" in (carry.quality, u.quality) else u.quality)
            carry = None
        if len(u.text) < MIN_UNIT_CHARS:
            carry = u
            continue
        out.append(u)
    if carry is not None:
        prev = next((i for i in range(len(out) - 1, -1, -1) if out[i].kind == "text"), None)
        if prev is None:
            out.append(carry)
        else:
            p = out[prev]
            out[prev] = replace(p, text=p.text + "\n\n" + carry.text, page_end=_max(p.page_end, carry.page_end),
                                quality="review" if "review" in (p.quality, carry.quality) else p.quality)
    return out


def _min(a, b):
    vals = [v for v in (a, b) if v is not None]
    return min(vals) if vals else None


def _max(a, b):
    vals = [v for v in (a, b) if v is not None]
    return max(vals) if vals else None


def units_from_chunks(chunks: list, meta: dict, page_status: dict, paged: bool = True) -> list:
    doc_parent = _uid(meta, "doc")
    tables: dict = {}
    units = []
    for c in chunks:
        page = c.page if paged and c.page else None
        page_end = (c.page_end or c.page) if page else None
        prefix = nas_prefix(meta, c.clause_path)
        q = _worst(page_status, page, page_end)
        common = dict(page=page, page_end=page_end, bbox=None, lang=lang_of(c.text), script=script_of(c.text),
                      quality=q, prefix=prefix)
        if c.kind == "table":
            tid = tables.setdefault(c.table_id, _uid(meta, "table", c.table_id))
            # the whole table may come in pieces: the first piece is the parent of its rows
            uid = tid if not any(u.unit_id == tid for u in units) else _uid(meta, "table", c.table_id, c.index)
            units.append(Unit(uid, "table", c.text, parent_id=doc_parent, **common))
        elif c.kind == "table_row":
            tid = tables.setdefault(c.table_id, _uid(meta, "table", c.table_id))
            units.append(Unit(_uid(meta, "row", c.table_id, c.row_index), "table_row", c.text, parent_id=tid, **common))
        else:
            section = _uid(meta, "section", " > ".join(c.clause_path)) if c.clause_path else doc_parent
            units.append(Unit(_uid(meta, "text", c.index), "text", c.text, parent_id=section, **common))
    return _merge_small(units)


def pdf_units(blocks: list, meta: dict, page_status: dict) -> list:
    """Units of one PDF from its layout blocks (pipeline.process_pdf)."""
    chunks = C.chunk_blocks(blocks, {}, min_letters=1)
    return units_from_chunks(chunks, meta, page_status, paged=True)


def docx_units(data: bytes, meta: dict) -> tuple:
    """(units, flags) of one .docx: what a reader sees, nothing hidden."""
    text, flags = docx_clean.docx_text(data)
    blocks = layout.text_blocks(text, 0)
    chunks = C.chunk_blocks(blocks, {}, min_letters=1)
    units = units_from_chunks(chunks, meta, {}, paged=False)
    if flags:
        units = [replace(u, quality="review") for u in units]
    return units, dict(flags)


def drawing_record_unit(fields: dict, meta: dict, page: int = 1) -> Unit | None:
    """One drawing_record unit from title-block fields (S6.05), e.g.
    "Drawing TRJ/A/101 rev R2, GROUND FLOOR PLAN (architecture, gfc)"."""
    v = {k: (f.get("value") if isinstance(f, dict) else getattr(f, "value", None)) for k, f in fields.items()}
    if not v.get("drawing_no") and not v.get("sheet_title"):
        return None
    text = f"Drawing {v.get('drawing_no') or ''}" + (f" rev {v['revision']}" if v.get("revision") else "")
    text += f", {v['sheet_title']}" if v.get("sheet_title") else ""
    extra = [x for x in (v.get("discipline"), v.get("stage")) if x]
    text += f" ({', '.join(extra)})" if extra else ""
    return Unit(_uid(meta, "drawing", page), "drawing_record", nfc(text.strip()), page, page, None, lang_of(text),
                script_of(text), "ok", _uid(meta, "doc"), nas_prefix(meta, []))


def length_report(units: list) -> dict:
    lengths = sorted(len(u.text) for u in units)
    q = lambda p: lengths[min(len(lengths) - 1, int(p * len(lengths)))] if lengths else 0
    return {"units": len(units), "by_kind": dict(Counter(u.kind for u in units)), "p10": q(0.1), "p50": q(0.5),
            "p90": q(0.9), "under_80_non_row": sum(1 for u in units if len(u.text) < MIN_UNIT_CHARS and u.kind not in ("table_row", "table")),
            "without_parent": sum(1 for u in units if not u.parent_id)}

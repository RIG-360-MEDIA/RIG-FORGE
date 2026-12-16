"""Chunking by meaning (RIG Forge data plan, step 5).

A pure library: layout Blocks in (forge_ingest.layout.Block / Table, from
Docling, the text layer, Kruti-converted text or dots.ocr via
meaning_adapters), meaning chunks out. No I/O, no embedding, no index writes.

What a chunk is
- provision: a clause or a pack of short sibling clauses, kept whole, with its
  number and heading in the text; a clause that does not fit splits at
  sub-clause boundaries first, then at sentence boundaries, never mid-sentence
  unless one sentence alone is over the bound.
- table_row: one table row with its column headers, the caption and the
  group/zone label repeated in the chunk text. Rows are never split and never
  dropped (F-08). A small table is one `table` chunk instead.
- Every chunk has a context header ("State > Authority > Title > 4.2.1
  Setbacks") that is stored apart from the text and prepended for embedding
  (F-07), the page (and page_end), the anchors (page, bbox) and a parent id for
  parent expansion (the parent text is stored in Result.parents, not embedded).

Lessons from struct v2 (see step0/step5/lessons.md) that shape this file:
- no whole-table duplicate next to its rows (rows and table competed);
- raw row cells stay contiguous in the text, next to the verbalised values;
- a garble check on segments is structural, never a word list ('vibhinn');
- short numeric chunks are kept; only empty / page-number junk is dropped;
- overlap is one sentence, written once, only inside a clause that had to split.
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from dataclasses import dataclass, field

from .chunk import boundary_at_or_before, normalise
from .layout import CAPTION, FOOTNOTE, HEADING, LIST, TABLE, TEXT, Block, Table

CHUNKER_NAME = "meaning"
CHUNKER_VERSION = "meaning v1 (provision / table_row, context header, parents, sentence overlap once)"

_DEV_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_DEV = re.compile(r"[ऀ-ॿ]")
_LETTER = re.compile(r"[^\W\d_]|[ऀ-ःऺ-ॏ]")


@dataclass(frozen=True)
class Config:
    max_chars: int = 1500  # hard bound of one chunk's text (Latin script)
    pack_chars: int = 1100  # a clause and its children are one chunk up to this
    dev_scale: float = 0.75  # Devanagari costs more tokens per char
    overlap_sentences: int = 1  # only between pieces of one split clause
    min_lead_chars: int = 160  # shorter than this, a clause leads the next one
    small_table_chars: int = 1000
    small_table_rows: int = 12
    row_group_chars: int = 0  # 0: one chunk per row. >0: consecutive rows packed up to this size, header repeated once
    row_line_chars: int = 500  # the raw 'Row:' line is written only for rows up to this size
    max_row_chars: int = 2400  # a longer row is split by sentences, flagged
    parent_chars: int = 4500
    parent_table_chars: int = 12000
    header_labels: int = 3  # clause path labels kept in the context header
    label_chars: int = 60
    repeat_pages: int = 4  # a short line on this many pages is a running header


@dataclass(frozen=True)
class Meta:
    doc_id: str
    pdf: str = ""
    state: str = ""
    authority: str = ""
    title: str = ""


@dataclass
class MChunk:
    chunk_id: str
    kind: str  # provision | table_row | table
    text: str
    context_header: str
    page: int
    page_end: int
    number: str = ""
    heading: str = ""
    clause_path: list = field(default_factory=list)
    anchors: list = field(default_factory=list)  # [(page, (x0, y0, x1, y1))]
    parent_id: str = ""
    table_id: str = ""
    row_index: int = -1
    row_end: int = -1
    columns: list = field(default_factory=list)
    caption: str = ""
    lang: str = "en"
    overlap_chars: int = 0
    part: int = 0
    header_missing: bool = False
    row_split: bool = False
    pdf: str = ""

    @property
    def embed_text(self) -> str:
        return f"{self.context_header}\n{self.text}" if self.context_header else self.text


@dataclass
class Result:
    chunks: list
    parents: dict

    def stats(self) -> dict:
        sizes = sorted(len(c.text) for c in self.chunks)
        n = len(sizes)
        kinds: dict = {}
        for c in self.chunks:
            kinds[c.kind] = kinds.get(c.kind, 0) + 1
        return {
            "chunks": n, "kinds": kinds,
            "chars_p50": sizes[n // 2] if n else 0, "chars_p90": sizes[int(n * 0.9)] if n else 0,
            "chars_max": sizes[-1] if n else 0, "chars_min": sizes[0] if n else 0,
            "embed_letters_lt40": sum(1 for c in self.chunks if letter_count(c.embed_text) < 40),
            "header_missing_rows": sum(1 for c in self.chunks if c.header_missing),
            "rows_split": sum(1 for c in self.chunks if c.row_split),
        }


# -- text helpers -----------------------------------------------------------

def digits(s: str) -> str:
    return (s or "").translate(_DEV_DIGITS)


def letter_count(s: str) -> int:
    return len(_LETTER.findall(s or ""))


def lang_of(text: str) -> str:
    letters = letter_count(text)
    return "hi" if letters and len(_DEV.findall(text)) / letters >= 0.3 else "en"


def is_garbled(s: str) -> bool:
    """Structural garble check (never a word list: struct v2 flagged the real
    word विभिन्न). Signs of broken extraction: replacement or private-use
    characters, a run of legacy Latin-1 glyphs, a vowel sign ि after an
    independent vowel, a matra at a word start, or a doubled matra."""
    if not s:
        return False
    if re.search("[�-]", s):
        return True
    letters = max(1, letter_count(s))
    if len(re.findall("[À-ÿŒœ‘-„]", s)) / letters > 0.2:
        return True
    if re.search("[ऄ-औ][िी]", s):  # एिं
        return True
    if re.search(r"(?:^|\s)[ा-ौ]", s):  # matra at a word start
        return True
    if re.search("([ा-ॄे-ौ])\\1", s):  # ाा
        return True
    return False


def _clean(s: str, n: int) -> str:
    s = " ".join(normalise(s).split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


# -- sentences --------------------------------------------------------------

_ABBR = {"no", "nos", "sr", "dr", "mr", "mrs", "ms", "st", "rs", "viz", "approx", "max", "min", "cl", "sl", "dt", "vs", "etc", "fig", "ref", "sec", "art"}
_TERM = re.compile(r"[.।?!]+(?=[\"')\]]*\s+)")
_NEXT = re.compile(r"[\"'(\[]*[A-Zऀ-ॣ०-ॿ0-9]")


def sentences(text: str) -> list:
    """Sentence pieces, each keeping its terminator. U+0970 (the Hindi
    abbreviation sign Kruti conversion yields) is not a terminator."""
    out, start = [], 0
    for m in _TERM.finditer(text):
        end = m.end()
        rest = text[end:].lstrip()
        if not rest or not _NEXT.match(rest):
            continue
        tok = re.findall(r"[A-Za-z]+$", text[start:m.start()])
        if text[m.start()] == "." and tok and (tok[0].lower() in _ABBR):
            continue
        piece = text[start:end].strip()
        if piece:
            out.append(piece)
        start = end
    tail = text[start:].strip()
    if tail:
        out.append(tail)
    return out


def _hard_split(s: str, limit: int) -> list:
    """One sentence longer than the bound: cut at ; , or a space, at a
    grapheme boundary."""
    out = []
    while len(s) > limit:
        cut = limit
        for sep in ("; ", ", ", " "):
            k = s.rfind(sep, int(limit * 0.5), limit)
            if k > 0:
                cut = k + len(sep)
                break
        cut = boundary_at_or_before(s, cut) or cut
        out.append(s[:cut].strip())
        s = s[cut:].strip()
    if s:
        out.append(s)
    return out


def split_by_sentences(text: str, limit: int, overlap_sentences: int) -> list:
    """Pieces <= limit chars (overlap included). Returns (piece, overlap_chars)."""
    sents = []
    for s in sentences(text):
        sents.extend(_hard_split(s, limit) if len(s) > limit else [s])
    pieces, cur, cur_len, ov = [], [], 0, 0
    carry: list = []
    for s in sents:
        add = len(s) + (1 if cur else 0)
        if cur and cur_len + add > limit:
            pieces.append((" ".join(cur), ov))
            carry = cur[-overlap_sentences:] if overlap_sentences else []
            # the overlap must leave room for new text
            while carry and sum(len(x) + 1 for x in carry) + len(s) > limit:
                carry = carry[1:]
            ov = sum(len(x) + 1 for x in carry)
            cur, cur_len = list(carry), ov - 1 if carry else 0
            add = len(s) + (1 if cur else 0)
        cur.append(s)
        cur_len += add
    if cur and (not pieces or len(cur) > len(carry)):
        pieces.append((" ".join(cur), ov))
    return pieces


# -- clause markers ---------------------------------------------------------

_KEYWORD = r"(?:clause|section|rule|regulation|reg\.?|bye-?law|para(?:graph)?|नियम|खण्ड|खंड|धारा|उपविधि|विनियम)"
_CHAPTER = re.compile(
    r"^\s*(chapter|part|schedule|appendix|annex(?:ure)?|अध्याय|भाग|अनुसूची|परिशिष्ट)(?=[\s\-–:.\d]|$)\s*[-–:.]?\s*"
    r"([0-9]{1,3}|[ivxlc]{1,6}(?![a-z]))?\s*[-–:.]?\s*(.*)$", re.I | re.S)
_NUMBER = re.compile(rf"^\s*(?:({_KEYWORD})\s*)?(\d{{1,3}}(?:\.\d{{1,3}}){{0,6}})(?![\d%])(\.?)\s*([.):\-–]?)\s*(.*)$", re.I | re.S)
_PAREN = re.compile(r"^\s*\(\s*([a-z]{1,2}|[ivxlc]{1,6}|\d{1,2}|[क-ह]{1,2})\s*\)\s*(.*)$", re.I | re.S)
_ROMAN = re.compile(r"^(?=[ivxlc]+$)c{0,3}(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$", re.I)
_UNIT = re.compile(r"^(?:m|mt|mtr|mts|sq|sqm|square|metres?|meters?|%|percent|cm|mm|ft|feet|times|hectares?|ha|km|kg|lakh|crore)\b", re.I)
RANK_CHAPTER, RANK_HEADING = 0.0, 0.5
RANK_PAREN, RANK_ALPHA, RANK_ROMAN = 20.0, 21.0, 22.0


@dataclass
class Marker:
    kind: str  # chapter | number | paren_num | alpha | roman
    number: str  # normalised key: "4.2.1", "a", "12"
    title: str
    text: str

    @property
    def rank(self) -> float:
        if self.kind == "chapter":
            return RANK_CHAPTER
        if self.kind == "number":
            return 1.0 + self.number.count(".")
        return {"paren_num": RANK_PAREN, "alpha": RANK_ALPHA, "roman": RANK_ROMAN}[self.kind]

    @property
    def label(self) -> str:
        if self.kind == "chapter":
            return self.text
        key = f"({self.number})" if self.kind != "number" else self.number
        return f"{key} {self.title}".strip()


def _title(rest: str) -> str:
    """A clause title: the first phrase up to a full stop when short, else the
    first 8 words."""
    rest = " ".join(rest.split())
    m = re.match(r"^(.{3,70}?)[.:।](?:\s|$)", rest)
    if m and len(m.group(1).split()) <= 10:
        return m.group(1).strip()
    return " ".join(rest.split()[:8])


def parse_marker(text: str, allow_bare: bool = False):
    """The clause marker a block starts with, or None. Devanagari numerals are
    normalised ("४.२.१" -> "4.2.1"). allow_bare lets a heading block start with
    a plain integer ("5 DEFINITIONS")."""
    t = digits((text or "").strip())
    if not t:
        return None
    m = _CHAPTER.match(t)
    if m and (m.group(2) or m.group(1).isupper() or not m.group(1).isascii()):
        return Marker("chapter", (m.group(2) or "").lower(), _title(m.group(3)), " ".join(t.split())[:120])
    m = _NUMBER.match(t)
    if m:
        kw, num, dot, punct, rest = m.groups()
        rest = rest.strip()
        if int(num.split(".")[0]) == 0 or not rest:
            return Marker("number", num, "", t) if (rest == "" and (kw or dot or punct or "." in num)) and len(t) < 40 and int(num.split(".")[0]) > 0 else None
        if _UNIT.match(rest):
            return None
        single = "." not in num
        explicit = bool(kw) or bool(dot) or bool(punct)
        starts_ok = bool(re.match(r"^[\"'(\[]*[A-Zऀ-ॿ0-9]", rest))
        if kw:
            return Marker("number", num, _title(rest), t)
        if single and not (explicit or allow_bare):
            return None
        if single and punct == "" and dot == "" and not allow_bare:
            return None
        if not starts_ok:
            return None
        if not single and dot == "" and punct == "" and rest[:1].islower():
            return None
        return Marker("number", num, _title(rest), t)
    m = _PAREN.match(t)
    if m:
        key = m.group(1).lower()
        if key.isdigit():
            kind = "paren_num"
        elif _ROMAN.match(key) and (len(key) > 1 or key in "ivxlc"):
            kind = "roman"
        else:
            kind = "alpha"
        return Marker(kind, key, _title(m.group(2)), t)
    return None


# -- tables -----------------------------------------------------------------

_COLNUM = re.compile(r"^\(?\d{1,2}\)?$")


def column_names(header_rows: list) -> list:
    if not header_rows:
        return []
    n = max(len(r) for r in header_rows)
    names = []
    for c in range(n):
        parts = []
        for h in header_rows:
            v = " ".join((h[c] if c < len(h) else "").split())
            if v and v not in parts:
                parts.append(v)
        names.append(" / ".join(parts) or f"Column {c + 1}")
    return names


def _header_split(table: Table) -> tuple:
    if table.header_rows:
        return table.rows[: table.header_rows], table.rows[table.header_rows:]
    if len(table.rows) >= 2:
        first = " ".join(table.rows[0])
        letters = sum(ch.isalpha() for ch in first)
        nums = sum(ch.isdigit() for ch in first)
        if letters >= 3 and letters > 2 * nums and all(c.strip() for c in table.rows[0][:2]):
            return table.rows[:1], table.rows[1:]
    return [], table.rows


def _is_group_row(row: list, ncols: int) -> bool:
    filled = [i for i, c in enumerate(row) if c.strip()]
    return ncols >= 3 and len(filled) == 1 and filled[0] == 0 and letter_count(row[0]) >= 3


def _row_skip(row: list) -> bool:
    cells = [c for c in row if c.strip()]
    return not cells or all(_COLNUM.match(c.strip()) for c in cells)


def table_markdown(caption: str, cols: list, rows: list) -> str:
    out = [caption] if caption else []
    if cols:
        out.append("Columns: " + " | ".join(cols))
    out += ["Row: " + " | ".join(r) for r in rows]
    return "\n".join(out)


# -- sections ---------------------------------------------------------------

@dataclass
class _Sec:
    marker: object  # Marker | None
    label: str
    rank: float
    parent: object = None
    paras: list = field(default_factory=list)  # (page, bbox, text)
    tables: list = field(default_factory=list)  # (Block, caption_before)
    children: list = field(default_factory=list)
    _size: int = -1

    def own_text(self) -> str:
        return "\n".join(t for _, _, t in self.paras)

    @property
    def size(self) -> int:
        if self._size < 0:
            self._size = len(self.own_text()) + sum(c.size + 1 for c in self.children)
        return self._size

    def first_clause(self):
        """The first clause marker at or below this section (a chapter has a
        key but is not a clause number)."""
        if self.marker is not None and self.marker.kind != "chapter":
            return self.marker
        for c in self.children:
            m = c.first_clause()
            if m is not None:
                return m
        return None

    def first_clause_sec(self):
        if self.marker is not None and self.marker.kind != "chapter":
            return self
        for c in self.children:
            m = c.first_clause_sec()
            if m is not None:
                return m
        return self

    def flat(self) -> list:
        out = list(self.paras)
        for c in self.children:
            out.extend(c.flat())
        return out

    def path_labels(self) -> list:
        out, s = [], self
        while s is not None and s.label is not None:
            if s.label:
                out.append(s.label)
            s = s.parent
        return out[::-1]


def _noise_keys(blocks: list, cfg: Config) -> set:
    pages: dict = {}
    for b in blocks:
        if b.kind in (TEXT, LIST, HEADING, FOOTNOTE) and len(b.text) < 70 and parse_marker(b.text) is None:
            pages.setdefault(re.sub(r"\d+", "#", digits(b.text)).strip().lower(), set()).add(b.page)
    return {k for k, v in pages.items() if len(v) >= cfg.repeat_pages and k}


_PAGENO = re.compile(r"^\s*(?:page\s*)?\d{1,4}(?:\s*(?:of|/)\s*\d{1,4})?\s*$", re.I)


def _prepare(blocks: list, cfg: Config) -> list:
    noise = _noise_keys(blocks, cfg)
    out, prev = [], None
    for b in blocks:
        if b.kind == TABLE:
            out.append(b)
            prev = None
            continue
        text = " ".join(normalise(b.text).split()) if "\n" not in b.text else normalise(b.text).strip()
        if not text:
            continue
        if _PAGENO.match(digits(text)):
            continue
        if re.sub(r"\d+", "#", digits(text)).strip().lower() in noise:
            continue
        if prev is not None and prev[0] == b.page and prev[1] == text:
            continue  # faux-bold duplicate
        prev = (b.page, text)
        out.append(Block(b.kind, b.page, text, b.bbox, b.level, None))
    return out


def _union(boxes: list) -> list:
    per: dict = {}
    for page, box in boxes:
        if not box or len(box) != 4:
            per.setdefault(page, None)
            continue
        cur = per.get(page)
        per[page] = tuple(box) if cur is None else (min(cur[0], box[0]), min(cur[1], box[1]), max(cur[2], box[2]), max(cur[3], box[3]))
    return [(p, b) for p, b in sorted(per.items()) if b is not None] or [(p, ()) for p in sorted(per)]


class _Builder:
    def __init__(self, meta: Meta, cfg: Config):
        self.meta, self.cfg = meta, cfg
        self.chunks: list = []
        self.parents: dict = {}
        self.n_tables = 0
        self.prev_tables: list = []
        self._pkey: dict = {}

    # context header
    def header(self, labels: list, extra: str = "") -> str:
        m = self.meta
        parts = [m.state, m.authority, m.title]
        parts = [_clean(p, self.cfg.label_chars + 20) for p in parts if p and not is_garbled(p)]
        seen = list(parts)
        for lab in labels[-self.cfg.header_labels:]:
            lab = _clean(lab, self.cfg.label_chars)
            if lab and not is_garbled(lab) and lab not in seen:
                seen.append(lab)
        if extra and extra not in seen:
            seen.append(_clean(extra, self.cfg.label_chars + 20))
        return " > ".join(seen)

    def limit(self, text: str) -> int:
        return int(self.cfg.max_chars * (self.cfg.dev_scale if lang_of(text) == "hi" else 1))

    def add(self, kind, text, labels, paras_or_boxes, number="", heading="", parent_id="", extra_header="", **kw):
        text = text.strip()
        if not text or not (letter_count(text) or re.search(r"\d", text)):
            return None
        if kind == "provision" and len(re.findall(r"[^\W_]", text)) < 3:
            return None  # a lone marker or stray glyph; table rows are exempt (F-08)
        pages = [p for p, *_ in paras_or_boxes] or [1]
        boxes = [(p, bb) for p, bb, *_ in paras_or_boxes]
        c = MChunk(
            chunk_id=f"{self.meta.doc_id}:{len(self.chunks):05d}", kind=kind, text=text,
            context_header=self.header(labels, extra_header), page=min(pages), page_end=max(pages),
            number=number, heading=heading, clause_path=list(labels), anchors=_union(boxes),
            parent_id=parent_id, lang=lang_of(text), pdf=self.meta.pdf, **kw)
        self.chunks.append(c)
        return c

    # provisions
    def parent_for(self, sec: _Sec) -> str:
        """The largest enclosing clause whose whole text fits parent_chars
        (the text handed to the model on expansion); stored once, not embedded."""
        best = sec
        while best.parent is not None and best.parent.label is not None and best.parent.size <= self.cfg.parent_chars:
            best = best.parent
        key = id(best)
        if key not in self._pkey:
            self._pkey[key] = f"{self.meta.doc_id}:p{len(self._pkey):05d}"
            flat = best.flat()
            self.parents[self._pkey[key]] = {
                "text": "\n".join(t for _, _, t in flat), "page": min((p for p, *_ in flat), default=1),
                "page_end": max((p for p, *_ in flat), default=1), "number": best.marker.number if best.marker else "",
                "header": self.header(best.path_labels()),
            }
        return self._pkey[key]

    def emit_group(self, group: list, carry: list, parent_sec: _Sec):
        paras = list(carry)
        for n in group:
            paras.extend(n.flat())
        text = "\n".join(t for _, _, t in paras)
        first = group[0]
        lead = first.first_clause_sec()
        labels = lead.path_labels() if len(group) == 1 or lead is not first else (first.parent.path_labels() if first.parent else []) + [first.label]
        fm = first.first_clause()
        number = fm.number if fm else ""
        heading = fm.title if fm else ""
        pid = self.parent_for(first)
        lim = self.limit(text)
        if len(text) <= lim:
            self.add("provision", text, labels, paras, number, heading, pid)
        else:
            for k, (piece, ov) in enumerate(split_by_sentences(text, lim, self.cfg.overlap_sentences)):
                self.add("provision", piece, labels, paras, number, heading, pid, overlap_chars=ov, part=k)
        for n in group:
            self.emit_tables(n)

    def emit_node_list(self, nodes: list, carry: list, parent_sec: _Sec):
        group, gsize = [], 0
        pending = list(carry)
        for n in nodes:
            big = n.size > self.cfg.pack_chars
            if big:
                if group:
                    if gsize < self.cfg.min_lead_chars:
                        # a few words (a marker, a heading line): they lead the next clause
                        for g in group:
                            pending.extend(g.flat())
                    else:
                        self.emit_group(group, pending, parent_sec)
                        pending = []
                    group, gsize = [], 0
                self.emit_large(n, pending)
                pending = []
                continue
            if group and gsize + n.size > self.cfg.pack_chars:
                self.emit_group(group, pending, parent_sec)
                group, gsize, pending = [], 0, []
            group.append(n)
            gsize += n.size
        if group:
            self.emit_group(group, pending, parent_sec)
        elif pending:
            labels = parent_sec.path_labels() if parent_sec is not None else []
            self.add("provision", "\n".join(t for _, _, t in pending), labels, pending, parent_id="")

    def emit_large(self, n: _Sec, carry: list):
        own = list(carry) + list(n.paras)
        own_len = sum(len(t) + 1 for _, _, t in own)
        if n.children and own_len < 160:
            # a heading line alone: it leads the first child group
            self.emit_tables(n)
            self.emit_node_list(n.children, own, n)
            return
        if own:
            text = "\n".join(t for _, _, t in own)
            lim = self.limit(text)
            labels = n.path_labels()
            fm = n.first_clause()
            number = fm.number if fm else ""
            heading = fm.title if fm else ""
            pid = self.parent_for(n)
            if len(text) <= lim:
                self.add("provision", text, labels, own, number, heading, pid)
            else:
                for pos in _pack_paras(own, lim):
                    t = "\n".join(x[2] for x in pos)
                    if len(t) <= lim:
                        self.add("provision", t, labels, pos, number, heading, pid)
                    else:
                        for k, (piece, ov) in enumerate(split_by_sentences(t, lim, self.cfg.overlap_sentences)):
                            self.add("provision", piece, labels, pos, number, heading, pid, overlap_chars=ov, part=k)
        self.emit_tables(n)
        self.emit_node_list(n.children, [], n)

    # tables
    def emit_tables(self, sec: _Sec):
        for blk in sec.tables:
            self.table_chunks(blk, sec)
        sec.tables = []

    def table_chunks(self, blk: Block, sec: _Sec):
        t = blk.table
        self.n_tables += 1
        tid = f"{self.meta.doc_id}:t{self.n_tables}"
        header, body = _header_split(t)
        cols = column_names(header)
        carried = False
        if not cols:
            prev = self.prev_tables[-1] if self.prev_tables else None
            if prev is not None and prev[0] == t.ncols and 0 <= t.page_start - prev[2] <= 1 and prev[1]:
                cols, carried = prev[1], True
        self.prev_tables.append((t.ncols, cols, t.page_end))
        caption = " ".join((t.caption or "").split())[:160]
        labels = sec.path_labels() if sec is not None else []
        boxes = [(p, bb) for p, bb in (t.boxes or [])] or [(t.page_start, ())]
        rows = [r for r in body if not _row_skip(r)]
        raw_len = sum(len(" | ".join(r)) + 6 for r in rows)
        self.parents[tid] = {
            "text": table_markdown(caption, cols, [[c for c in r] for r in rows])[: self.cfg.parent_table_chars],
            "page": t.page_start, "page_end": t.page_end, "number": "", "header": self.header(labels, f"Table: {caption}" if caption else ""),
        }
        extra = f"Table: {caption}" if caption else ""
        if len(rows) <= self.cfg.small_table_rows and raw_len <= self.cfg.small_table_chars:
            text = table_markdown(caption, cols, rows)
            self.add("table", text, labels, [(p, bb) for p, bb in boxes] if boxes else [(t.page_start, ())], parent_id=tid,
                     extra_header=extra, table_id=tid, columns=cols, caption=caption, header_missing=not cols)
            self.fix_pages(t)
            return
        group, pack, pack_len = "", [], 0

        def flush_pack():
            nonlocal pack, pack_len
            if len(pack) == 1:
                self.row_chunk(pack[0][1], pack[0][0], cols, caption, pack[0][2], tid, labels, boxes, t, extra, carried)
            elif pack:
                self.rows_chunk(pack, cols, caption, tid, labels, boxes, t, extra)
            pack, pack_len = [], 0

        for r, row in enumerate(body):
            if _row_skip(row):
                continue
            if _is_group_row(row, t.ncols):
                flush_pack()
                group = " ".join(row[0].split())
                continue
            rl = len(" | ".join(row)) + 8
            if self.cfg.row_group_chars <= 0:
                self.row_chunk(row, r, cols, caption, group, tid, labels, boxes, t, extra, carried)
                continue
            if pack and (pack_len + rl > self.cfg.row_group_chars or pack[0][2] != group):
                flush_pack()
            pack.append((r, row, group))
            pack_len += rl
        flush_pack()

    def rows_chunk(self, pack, cols, caption, tid, labels, boxes, t, extra):
        """Consecutive short rows in one chunk: caption, group and column names
        once, then one 'Row:' line per row. Never splits a row."""
        pre = ([caption] if caption else []) + ([f"Group: {pack[0][2]}"] if pack[0][2] else []) + (["Columns: " + " | ".join(cols)] if cols else [])
        lines = ["Row: " + " | ".join(" ".join(c.split()) for c in row) for _, row, _ in pack]
        c = self.add("table_row", "\n".join(pre + lines), labels, [(t.page_start, boxes[0][1] if boxes else ())], parent_id=tid,
                     extra_header=extra, table_id=tid, row_index=pack[0][0], columns=cols, caption=caption, header_missing=not cols)
        if c is not None:
            c.row_end = pack[-1][0]
            c.page, c.page_end = t.page_start, t.page_end
            c.anchors = _union(boxes)

    def fix_pages(self, t: Table):
        c = self.chunks[-1]
        c.page, c.page_end = t.page_start, t.page_end

    def row_chunk(self, row, r, cols, caption, group, tid, labels, boxes, t, extra, carried):
        cells = [" ".join(c.split()) for c in row]
        raw = " | ".join(cells)
        pre = []
        if caption:
            pre.append(caption)
        if group:
            pre.append(f"Group: {group}")
        if cols:
            pre.append("Columns: " + " | ".join(cols))

        def body_lines(cs):
            lines = ["Row: " + " | ".join(cs)] if len(" | ".join(cs)) <= self.cfg.row_line_chars else []
            pairs = [f"{n}: {v}" for n, v in zip(cols, cs) if v.strip()] if cols else []
            if pairs:
                lines.append("Values: " + "; ".join(pairs))
            elif not lines:
                lines.append("Row: " + " | ".join(cs))
            return lines

        text = "\n".join(pre + body_lines(cells))
        if len(raw) <= self.cfg.max_row_chars:
            self.add("table_row", text, labels, [(t.page_start, boxes[0][1] if boxes else ())], parent_id=tid, extra_header=extra,
                     table_id=tid, row_index=r, columns=cols, caption=caption, header_missing=not cols)
            c = self.chunks[-1]
            c.page, c.page_end = t.page_start, t.page_end
            c.anchors = _union(boxes)
            return
        # one row longer than the bound: its longest cell is split at sentence
        # boundaries, every piece repeats the header and the other cells; flagged
        longest = max(range(len(cells)), key=lambda i: len(cells[i]))
        budget = max(400, self.cfg.max_row_chars - (len(raw) - len(cells[longest])))
        for k, (piece, ov) in enumerate(split_by_sentences(cells[longest], budget, 0)):
            cs = list(cells)
            cs[longest] = piece
            c = self.add("table_row", "\n".join(pre + body_lines(cs)), labels, [(t.page_start, boxes[0][1] if boxes else ())], parent_id=tid,
                         extra_header=extra, table_id=tid, row_index=r, columns=cols, caption=caption, part=k, row_split=True,
                         header_missing=not cols)
            if c is not None:
                c.page, c.page_end = t.page_start, t.page_end


def _pack_paras(paras: list, lim: int, min_lead: int = 160) -> list:
    groups, cur, size = [], [], 0
    for p in paras:
        add = len(p[2]) + 1
        if cur and size + add > lim and size >= min_lead:  # a short lead-in stays with what follows
            groups.append(cur)
            cur, size = [], 0
        cur.append(p)
        size += add
    if cur:
        groups.append(cur)
    return groups


def _build_tree(blocks: list) -> tuple:
    root = _Sec(None, None, -1.0)  # label None marks the virtual root
    stack = [root]

    def open_sec(label, rank, marker):
        while len(stack) > 1 and stack[-1].rank >= rank:
            stack.pop()
        if marker is not None and marker.kind == "number":
            while len(stack) > 1 and stack[-1].marker is not None and stack[-1].marker.kind == "number" \
                    and not marker.number.startswith(stack[-1].marker.number + "."):
                stack.pop()
        sec = _Sec(marker, label, rank, stack[-1])
        stack[-1].children.append(sec)
        stack.append(sec)
        return sec

    pending_caption = ""
    for b in blocks:
        cur = stack[-1]
        if b.kind == TABLE:
            if pending_caption and not (b.table.caption or "").strip():
                b.table.caption = pending_caption
            pending_caption = ""
            cur.tables.append(b)
            continue
        if b.kind == CAPTION:
            pending_caption = b.text
            if re.match(r"^\s*(table|तालिका|सारणी)\b", b.text, re.I):
                continue
        if b.kind == HEADING:
            m = parse_marker(b.text, allow_bare=True)
            if m is not None:
                sec = open_sec(m.label, m.rank, m)
                sec.paras.append((b.page, b.bbox, b.text))
            else:
                sec = open_sec(_clean(b.text, 80), RANK_HEADING, None)
                sec.paras.append((b.page, b.bbox, b.text))
            continue
        m = parse_marker(b.text) if b.kind in (TEXT, LIST) else None
        if m is not None:
            sec = open_sec(m.label, m.rank, m)
            sec.paras.append((b.page, b.bbox, b.text))
            continue
        cur.paras.append((b.page, b.bbox, b.text))
        if cur.marker is not None and not cur.marker.title and len(cur.paras) == 2:
            cur.marker.title = _title(b.text)
            cur.label = cur.marker.label
    return root


def chunk_blocks(blocks: list, meta: Meta, cfg: Config = Config()) -> Result:
    b = _Builder(meta, cfg)
    root = _build_tree(_prepare(list(blocks), cfg))
    if root.paras:  # text before the first heading or clause
        text = "\n".join(t for _, _, t in root.paras)
        for k, (piece, ov) in enumerate(split_by_sentences(text, b.limit(text), cfg.overlap_sentences)):
            b.add("provision", piece, [], root.paras, overlap_chars=ov, part=k)
    b.emit_tables(root)
    b.emit_node_list(root.children, [], root)
    return Result(b.chunks, b.parents)


def text_hash(s: str) -> str:
    return hashlib.sha1(unicodedata.normalize("NFC", s).encode("utf-8")).hexdigest()[:16]

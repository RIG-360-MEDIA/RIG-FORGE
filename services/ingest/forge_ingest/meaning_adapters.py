"""Adapters from page inputs to layout Blocks for meaning_chunks.

- blocks_from_plain_text: a page of plain text (text layer, or Kruti-converted
  text from step0/kruti/kruti_convert.py): clause lines start new blocks,
  wrapped lines are joined.
- blocks_from_dots: one dots.ocr page JSON (layout cells with bbox, category,
  text; tables as HTML).
- table_from_html: dots.ocr / HTML tables with colspan and rowspan.
- blocks_from_fitz_page: OFFLINE evaluation only. PyMuPDF is AGPL and is not
  used in the product (the product reads with pdfium + Docling, whose Blocks
  feed meaning_chunks directly). Imported lazily.
"""
from __future__ import annotations

import re
from html.parser import HTMLParser

from .layout import CAPTION, FOOTNOTE, HEADING, LIST, TABLE, TEXT, Block, Table
from .meaning_chunks import digits, letter_count, parse_marker

_TERMINAL = tuple(".:;,?!।)")
_ALLCAPS = re.compile(r"^[^a-zऀ-ॿ]*[A-Z]{3,}[^a-zऀ-ॿ]*$")


def _is_heading_line(line: str, nxt: str) -> bool:
    s = line.strip()
    if not s or len(s) > 80:
        return False
    m = parse_marker(s)
    if m is not None and m.kind == "chapter":
        return True
    if _ALLCAPS.match(s) and letter_count(s) >= 6 and not s.endswith(_TERMINAL):
        return True
    if not s.endswith(_TERMINAL) and len(s) <= 60 and m is None and nxt and parse_marker(nxt) is not None and letter_count(s) >= 4:
        return True
    return False


def blocks_from_plain_text(text: str, page_no: int, bbox: tuple = ()) -> list:
    out: list = []
    para: list = []

    def flush():
        if para:
            t = " ".join(" ".join(p.split()) for p in para).strip()
            if t:
                out.append(Block(TEXT, page_no, t, bbox))
            para.clear()

    lines = text.replace("\r\n", "\n").split("\n")
    para_marker_only = [False]  # "(7)" alone on a line: the clause text follows on the next line
    for i, line in enumerate(lines):
        s = line.strip()
        nxt = lines[i + 1].strip() if i + 1 < len(lines) else ""
        if not s:
            flush()
            continue
        if _is_heading_line(s, nxt):
            flush()
            out.append(Block(HEADING, page_no, " ".join(s.split()), bbox))
            continue
        m = parse_marker(s)
        if m is not None and m.kind != "chapter":
            flush()
            para_marker_only[0] = not m.title
        elif para_marker_only[0]:
            para_marker_only[0] = False  # the marker's own text arrives: same block
        para.append(s)
    flush()
    return out


# -- tables from HTML -------------------------------------------------------

class _TableParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows: list = []  # [(in_head, [(text, colspan, rowspan)])]
        self._row = None
        self._cell = None
        self._head = False
        self._depth = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "table":
            self._depth += 1
        elif tag in ("thead",):
            self._head = True
        elif tag == "tbody":
            self._head = False
        elif tag == "tr":
            self._row = []
            self.rows.append((self._head, self._row))
        elif tag in ("td", "th") and self._row is not None:
            def num(k):
                try:
                    return max(1, int(a.get(k, 1)))
                except ValueError:
                    return 1
            self._cell = [[], num("colspan"), num("rowspan")]
        elif tag == "br" and self._cell is not None:
            self._cell[0].append(" ")

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._cell is not None and self._row is not None:
            self._row.append((" ".join("".join(self._cell[0]).split()), self._cell[1], self._cell[2]))
            self._cell = None
        elif tag == "thead":
            self._head = False

    def handle_data(self, data):
        if self._cell is not None:
            self._cell[0].append(data)


def table_from_html(html: str, page_no: int, caption: str = "", box: tuple = ()) -> Table:
    p = _TableParser()
    p.feed(html or "")
    grid: dict = {}
    head_rows = 0
    for r, (in_head, cells) in enumerate(p.rows):
        c = 0
        for text, cs, rs in cells:
            while (r, c) in grid:
                c += 1
            for dr in range(rs):
                for dc in range(cs):
                    grid[(r + dr, c + dc)] = text
            c += cs
        if in_head:
            head_rows = r + 1
    nr = len(p.rows)
    # a row-spanning header cell can reach into the first body row: keep it as header span only
    ncols = max((c for _, c in grid), default=-1) + 1
    rows = [[grid.get((r, c), "") for c in range(ncols)] for r in range(max(nr, (max((r for r, _ in grid), default=-1) + 1)))]
    return Table(page_no, page_no, rows, head_rows, ncols, caption, 1, [(page_no, box)] if box else [])


_DOTS_KIND = {
    "Section-header": HEADING, "Title": HEADING, "Text": TEXT, "List-item": LIST, "Caption": CAPTION,
    "Footnote": FOOTNOTE, "Formula": TEXT, "Table": TABLE,
}
_DOTS_SKIP = {"Page-header", "Page-footer", "Picture"}


def blocks_from_dots(page: dict) -> list:
    """dots.ocr page JSON -> Blocks in reading order (the model's order)."""
    page_no = int(page.get("page", 1))
    out = []
    for cell in page.get("cells") or []:
        cat = cell.get("category", "")
        if cat in _DOTS_SKIP:
            continue
        kind = _DOTS_KIND.get(cat)
        text = cell.get("text") or ""
        bbox = tuple(cell.get("bbox") or ())
        if kind == TABLE:
            t = table_from_html(text, page_no, box=bbox)
            if t.rows and t.ncols:
                out.append(Block(TABLE, page_no, "", bbox, 0, t))
            continue
        if kind is None or not text.strip():
            continue
        text = re.sub(r"<[^>]+>", " ", text)
        text = " ".join(text.split())
        if text:
            out.append(Block(kind, page_no, text, bbox))
    return out


# -- PyMuPDF (offline evaluation only) --------------------------------------

def _norm_tokens(s: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", digits(s).lower()))


def _table_plausible(raw: list, bbox: tuple, lines: list, min_fidelity: float = 0.9) -> bool:
    """Reject a ruling-line table that does not reproduce the page's own text:
    column-major output (a few rows whose cells hold many stacked lines), far
    fewer rows than text lines (tables.py rows_missing), or cell text, read row
    by row, that disagrees with the PDF text lines inside the box (the table
    fidelity check; measured: cell grids of tables with split rows lost quotes
    that the plain text held). The page text then stays text, in line order.
    lines = [(cx, cy, text)] of the page in PDF order."""
    stacked = sum(1 for r in raw for c in r if c and c.count("\n") >= 3)
    if len(raw) <= 3 and stacked >= 2:
        return False
    inside = [t for cx, cy, t in lines if bbox[0] <= cx <= bbox[2] and bbox[1] <= cy <= bbox[3]]
    if len(inside) >= 12 and len(raw) < max(3.0, 0.15 * len(inside)):
        return False
    if not inside:
        return True
    from rapidfuzz import fuzz
    cells = _norm_tokens(" ".join(c or "" for r in raw for c in r))
    text = _norm_tokens(" ".join(inside))
    if not cells or not text:
        return True
    return fuzz.ratio(cells, text) >= min_fidelity * 100


def blocks_from_fitz_page(page, page_no: int, text_override: str | None = None, tables: bool = True) -> list:
    """A text-layer page with layout: heading by font size / caps, tables by
    ruling lines. Blocks keep the PDF's own order (re-sorting by position
    scrambled the rows of unruled tables: measured against the plain text
    order); a detected table is placed where its first block was. With
    text_override (Kruti-converted text) the page goes through
    blocks_from_plain_text (tables are lost on those pages)."""
    if text_override is not None:
        return blocks_from_plain_text(text_override, page_no)
    d = page.get_text("dict")
    tblocks = [b for b in d["blocks"] if b.get("type") == 0]
    line_centres = [((l["bbox"][0] + l["bbox"][2]) / 2, (l["bbox"][1] + l["bbox"][3]) / 2, "".join(sp["text"] for sp in l["spans"]))
                    for b in tblocks for l in b["lines"]]
    found: list = []  # (bbox, Block)
    if tables and len(page.get_drawings()) >= 8:  # ruling lines needed; skipping line-free pages is only a speed-up
        try:
            for t in page.find_tables().tables:
                raw = t.extract()
                if not _table_plausible(raw, tuple(t.bbox), line_centres):
                    continue  # the page text stays as text (rows in line order)
                rows = [[" ".join((c or "").split()) for c in r] for r in raw]
                rows = [r for r in rows if any(r)]
                if len(rows) >= 2 and len(rows[0]) >= 2:
                    ncols = max(len(r) for r in rows)
                    rows = [r + [""] * (ncols - len(r)) for r in rows]
                    bb = tuple(t.bbox)
                    found.append((bb, Block(TABLE, page_no, "", bb, 0, Table(page_no, page_no, rows, 0, ncols, "", 1, [(page_no, bb)]))))
        except Exception:
            pass
    sizes = sorted(s["size"] for b in tblocks for l in b["lines"] for s in l["spans"] for _ in s["text"])
    body = sizes[len(sizes) // 2] if sizes else 10.0
    out: list = []
    placed = set()
    for b in tblocks:
        x0, y0, x1, y1 = b["bbox"]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        hit = next((i for i, (bb, _) in enumerate(found) if bb[0] <= cx <= bb[2] and bb[1] <= cy <= bb[3]), None)
        if hit is not None:
            if hit not in placed:
                placed.add(hit)
                out.append(found[hit][1])
            continue
        lines, big, bold, n = [], 0, 0, 0
        for l in b["lines"]:
            lines.append("".join(s["text"] for s in l["spans"]))
            for s in l["spans"]:
                k = len(s["text"].strip())
                n += k
                if s["size"] >= body * 1.15:
                    big += k
                if s["flags"] & 16:
                    bold += k
        text = "\n".join(lines)
        if not text.strip():
            continue
        flat = " ".join(text.split())
        if n and len(flat) <= 100 and (big / n > 0.6 or bold / n > 0.8):
            out.append(Block(HEADING, page_no, flat, (x0, y0, x1, y1)))
        else:
            out.extend(blocks_from_plain_text(text, page_no, (x0, y0, x1, y1)))
    out.extend(found[i][1] for i in range(len(found)) if i not in placed)
    return out

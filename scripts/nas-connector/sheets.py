"""
Plan P6 S6.03: spreadsheets to typed tables plus verbalised rows.

Today a sheet is packed into 1,200-character text, so a figure is cut off from
its header and sheet name (R1 1.1). Here each sheet is split into table
regions (blank rows / blank columns separate them), each region gets its
header rows (merged headers become "Parent / Child"), a units row, totals
rows and a type per column; numbers stay numbers (typed cells, formula text
kept beside the computed value). For retrieval (experiment E10):
  - arm V   one point per row, headers repeated: "f.xlsx, sheet Area, row 12:
            Plot area = 450 sq m; FAR = 1.8" (RAGONITE: verbalised rows beat
            markdown);
  - arm V+T plus one whole-table parent point the rows point at (parent_id).
Region rules are our own heuristics, tested on twelve office layouts
(test_sheet_regions.py). Standard library only; openpyxl is imported only
by load_xlsx (the connector already uses it). Not wired into the indexer:
the E10 decision picks the arm first.
"""
import csv
import hashlib
import io
import json
import re
import sqlite3
from dataclasses import dataclass, field

MAX_HEADER_ROWS = 3
DEFAULT_MAX_ROWS = 20000  # rows per table read into points; the rest counted in capped_rows

_UNIT_ALIASES = [
    (r"sq\.?\s*m(?:t|tr|eter|etre)?s?\.?|sqm|m2|m²|square\s+met(?:er|re)s?|वर्ग\s*मीटर|व\.?\s*मी\.?", "sq m"),
    (r"sq\.?\s*f(?:ee)?t\.?|sqft|ft2|ft²|square\s+feet|वर्ग\s*फुट", "sq ft"),
    (r"r[su]\.?|inr|₹|rupees?|रु\.?|रुपये", "Rs"),
    (r"%|percent|प्रतिशत", "%"),
    (r"(?:running\s+)?m(?:t|tr|eter|etre)?s?\.?|मीटर", "m"),
    (r"ft\.?|feet|फुट", "ft"),
    (r"ha|hectares?|हेक्टेयर", "ha"),
    (r"acres?|एकड़", "acre"),
    (r"nos?\.?|numbers?|संख्या", "nos"),
    (r"kg|kgs|किलो", "kg"),
]
_UNIT_RX = [(re.compile(rf"^\s*(?:{p})\s*$", re.I), u) for p, u in _UNIT_ALIASES]
_PAREN_UNIT = re.compile(r"\(([^()]{1,25})\)\s*$")
_TOTAL = re.compile(r"^\s*(grand\s+)?total\b|^\s*sub[\s-]*total\b|^\s*(कुल|योग)\b", re.I)
_NUM = re.compile(r"^\s*([-+]?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?)\s*(.*?)\s*$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$")


def unit_of(text):
    """Canonical unit for a unit word ("sq.m", "वर्ग मीटर", "Rs."), or None."""
    t = (text or "").strip().strip("()[]").strip()
    if not t:
        return None
    for rx, u in _UNIT_RX:
        if rx.match(t):
            return u
    return None


def parse_value(v):
    """(value, type, unit) of one cell. Numbers written as text ("1,50,000",
    "450 sq m", "45%") become numbers; ISO and d/m/y dates stay strings typed
    'date'."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None, "empty", None
    if isinstance(v, bool):
        return v, "text", None
    if isinstance(v, (int, float)):
        return v, "number", None
    if hasattr(v, "isoformat"):
        return v.isoformat()[:10] if not getattr(v, "hour", 0) else v.isoformat(), "date", None
    s = str(v).strip()
    if _DATE.match(s):
        return s, "date", None
    m = _NUM.match(s)
    if m:
        rest = m.group(2)
        unit = unit_of(rest) if rest else None
        if not rest or unit:
            raw = m.group(1).replace(",", "")
            num = float(raw) if "." in raw else int(raw)
            if unit == "%":
                return float(num), "percent", None
            return num, "number", unit
    return s, "text", None


@dataclass
class Grid:
    name: str
    rows: list
    merged: list = field(default_factory=list)  # (r0, c0, r1, c1), 0-based, inclusive
    formulas: dict = field(default_factory=dict)  # (r, c) -> "=SUM(B2:B3)"


@dataclass(frozen=True)
class Column:
    index: int
    header: str
    unit: str = None
    type: str = "text"  # text | number | percent | date | mixed | empty


@dataclass(frozen=True)
class Cell:
    row: int  # 0-based sheet row
    col: int  # 0-based sheet column
    header: str
    value: object
    type: str
    unit: str = None
    formula: str = None


@dataclass(frozen=True)
class TableRegion:
    sheet: str
    top: int
    left: int
    bottom: int
    right: int
    title: str
    header_rows: tuple
    unit_row: int
    total_rows: tuple
    data_rows: tuple
    columns: tuple
    kind: str  # table | key_value
    grid: Grid = field(compare=False, repr=False, default=None)

    @property
    def table_id(self):
        return hashlib.sha256(f"{self.sheet}:{self.top}:{self.left}:{self.bottom}:{self.right}".encode()).hexdigest()[:16]


def _filled(g):
    """Rows with merged ranges filled from their top-left cell."""
    width = max((len(r) for r in g.rows), default=0)
    rows = [list(r) + [None] * (width - len(r)) for r in g.rows]
    for r0, c0, r1, c1 in g.merged:
        if r0 >= len(rows) or c0 >= width:
            continue
        v = rows[r0][c0]
        for r in range(r0, min(r1, len(rows) - 1) + 1):
            for c in range(c0, min(c1, width - 1) + 1):
                rows[r][c] = v
    return rows


def _empty(v):
    return v is None or (isinstance(v, str) and not v.strip())


def _blocks(rows):
    """(top, bottom, left, right) rectangles separated by blank rows, then by blank columns."""
    out, r, n = [], 0, len(rows)
    while r < n:
        if all(_empty(v) for v in rows[r]):
            r += 1
            continue
        top = r
        while r < n and not all(_empty(v) for v in rows[r]):
            r += 1
        bottom = r - 1
        width = len(rows[0]) if rows else 0
        c = 0
        while c < width:
            if all(_empty(rows[i][c]) for i in range(top, bottom + 1)):
                c += 1
                continue
            left = c
            while c < width and not all(_empty(rows[i][c]) for i in range(top, bottom + 1)):
                c += 1
            out.append((top, bottom, left, c - 1))
    return out


def _is_text_row(vals):
    cells = [v for v in vals if not _empty(v)]
    if not cells:
        return False
    text = sum(1 for v in cells if parse_value(v)[1] == "text")
    return text / len(cells) >= 0.8


def _is_unit_row(vals):
    cells = [v for v in vals if not _empty(v)]
    return bool(cells) and all(isinstance(v, str) and unit_of(v) for v in cells)


def _col_letter(i):
    s = ""
    i += 1
    while i:
        i, rem = divmod(i - 1, 26)
        s = chr(65 + rem) + s
    return s


def detect_regions(g):
    rows = _filled(g)
    out = []
    for top, bottom, left, right in _blocks(rows):
        sub = [rows[r][left:right + 1] for r in range(top, bottom + 1)]
        r, title = 0, None
        while r < len(sub) - 1 and sum(not _empty(v) for v in sub[r]) == 1 and len(sub[r]) > 1 \
                and parse_value(next(v for v in sub[r] if not _empty(v)))[1] == "text":
            title = (title + " / " if title else "") + str(next(v for v in sub[r] if not _empty(v))).strip()
            r += 1
        header = []
        unit_row = None
        while r < len(sub) - 1 and len(header) < MAX_HEADER_ROWS:
            if header and _is_unit_row(sub[r]):
                unit_row = r
                r += 1
                break
            if _is_text_row(sub[r]) and not _is_unit_row(sub[r]):
                header.append(r)
                r += 1
                continue
            break
        ncols = right - left + 1
        data = list(range(r, len(sub)))
        kind = "table"
        if ncols == 2 and not header and all(not _empty(sub[i][0]) and parse_value(sub[i][0])[1] == "text" for i in data) \
                and any(parse_value(sub[i][1])[1] not in ("text", "empty") for i in data):
            kind = "key_value"  # a label / value sheet (area statement): no header row
        cols = []
        for c in range(ncols):
            parts = []
            for h in header:
                v = sub[h][c]
                if not _empty(v) and str(v).strip() not in parts:
                    parts.append(str(v).strip())
            name = " / ".join(parts) if parts else f"Column {_col_letter(left + c)}"
            unit = unit_of(sub[unit_row][c]) if unit_row is not None and not _empty(sub[unit_row][c]) else None
            if unit is None:
                for p in parts:
                    m = _PAREN_UNIT.search(p)
                    if m and unit_of(m.group(1)):
                        unit = unit_of(m.group(1))
            types = {parse_value(sub[i][c])[1] for i in data if not _TOTAL.match(str(sub[i][0] or ""))} - {"empty"}
            ctype = types.pop() if len(types) == 1 else ("empty" if not types else "mixed")
            cols.append(Column(left + c, name, unit, ctype))
        totals = tuple(top + i for i in data if isinstance(sub[i][0], str) and _TOTAL.match(sub[i][0]))
        out.append(TableRegion(g.name, top, left, bottom, right, title, tuple(top + h for h in header),
                               top + unit_row if unit_row is not None else None, totals,
                               tuple(top + i for i in data), tuple(cols), kind, g))
    return out


def typed_cells(region):
    """Every non-empty data cell with its column header, type, unit and formula."""
    out = []
    for r in region.data_rows:
        row = region.grid.rows[r] if r < len(region.grid.rows) else []
        for col in region.columns:
            raw = row[col.index] if col.index < len(row) else None
            value, typ, unit = parse_value(raw)
            if typ == "empty":
                continue
            out.append(Cell(r, col.index, col.header, value, typ, unit or col.unit, region.grid.formulas.get((r, col.index))))
    return out


def _fmt(value, typ, unit):
    if typ == "percent":
        v = f"{value:g}%"
    elif isinstance(value, float):
        v = f"{value:.6f}".rstrip("0").rstrip(".")
    else:
        v = str(value)
    return f"{v} {unit}" if unit and typ != "percent" else v


@dataclass(frozen=True)
class RowPoint:
    text: str
    row: int
    parent_id: str
    kind: str = "sheet_row"


@dataclass(frozen=True)
class ParentPoint:
    text: str
    parent_id: str
    capped_rows: int
    kind: str = "table"


def parent_id(region, file_name):
    return hashlib.sha256(f"{file_name}:{region.table_id}".encode()).hexdigest()[:16]


def verbalise_rows(region, file_name, max_rows=DEFAULT_MAX_ROWS):
    pid = parent_id(region, file_name)
    head = f"{file_name}, sheet {region.sheet}" + (f", {region.title}" if region.title else "")
    by_row = {}
    for c in typed_cells(region):
        by_row.setdefault(c.row, []).append(c)
    out = []
    for r in region.data_rows[:max_rows]:
        cells = by_row.get(r, [])
        if not cells:
            continue
        if region.kind == "key_value":
            label = next((c for c in cells if c.col == region.columns[0].index), None)
            vals = [c for c in cells if c is not label]
            body = f"{label.value if label else ''} = " + "; ".join(_fmt(c.value, c.type, c.unit) for c in vals)
        else:
            body = "; ".join(f"{c.header} = {_fmt(c.value, c.type, c.unit)}" for c in cells)
        tag = " (total)" if r in region.total_rows else ""
        out.append(RowPoint(f"{head}, row {r + 1}{tag}: {body}", r, pid))
    return out


def table_parent(region, file_name, max_rows=DEFAULT_MAX_ROWS):
    lines = [f"{file_name}, sheet {region.sheet}" + (f", {region.title}" if region.title else "")]
    if region.header_rows:
        lines.append(" | ".join(c.header + (f" ({c.unit})" if c.unit and f"({c.unit})" not in c.header else "") for c in region.columns))
    for r in region.data_rows[:max_rows]:
        row = region.grid.rows[r] if r < len(region.grid.rows) else []
        vals = []
        for c in region.columns:
            v, t, u = parse_value(row[c.index] if c.index < len(row) else None)
            vals.append("" if t == "empty" else _fmt(v, t, u))
        lines.append(" | ".join(vals))
    return ParentPoint("\n".join(lines), parent_id(region, file_name), max(0, len(region.data_rows) - max_rows))


# ── loaders ─────────────────────────────────────────────────────────────────

def load_csv(text, name="Sheet1", delimiter=None):
    if delimiter is None:
        try:
            delimiter = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|").delimiter
        except csv.Error:
            delimiter = ","
    return Grid(name, [list(r) for r in csv.reader(io.StringIO(text), delimiter=delimiter)])


def load_xlsx(data):
    """Every sheet of an .xlsx (bytes) as a Grid: computed values, formula
    text and merged ranges."""
    import openpyxl

    values = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    forms = openpyxl.load_workbook(io.BytesIO(data), data_only=False)
    out = []
    for ws in values.worksheets:
        wf = forms[ws.title]
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        formulas = {}
        for r in wf.iter_rows():
            for c in r:
                if isinstance(c.value, str) and c.value.startswith("="):
                    formulas[(c.row - 1, c.column - 1)] = c.value
        merged = [(m.min_row - 1, m.min_col - 1, m.max_row - 1, m.max_col - 1) for m in ws.merged_cells.ranges]
        out.append(Grid(ws.title, rows, merged, formulas))
    return out


# ── typed store (state.db; Postgres nas_tables after the E10 storage decision) ──

class SheetStore:
    def __init__(self, path):
        self.db = sqlite3.connect(path, timeout=120)
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS nas_tables (table_id TEXT PRIMARY KEY, server TEXT, path TEXT, sheet TEXT,
                top INTEGER, left_col INTEGER, bottom INTEGER, right_col INTEGER, title TEXT, kind TEXT,
                header_rows TEXT, total_rows TEXT, n_rows INTEGER);
            CREATE TABLE IF NOT EXISTS nas_columns (table_id TEXT, col INTEGER, header TEXT, unit TEXT, type TEXT,
                PRIMARY KEY (table_id, col));
            CREATE TABLE IF NOT EXISTS nas_cells (table_id TEXT, row INTEGER, col INTEGER, header TEXT, value_json TEXT,
                type TEXT, unit TEXT, formula TEXT, PRIMARY KEY (table_id, row, col));
        """)

    def put(self, server, path, region, cells):
        tid = hashlib.sha256(f"{server}:{path}:{region.table_id}".encode()).hexdigest()[:24]
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO nas_tables VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (tid, server, path, region.sheet, region.top, region.left, region.bottom, region.right,
                             region.title, region.kind, json.dumps(region.header_rows), json.dumps(region.total_rows),
                             len(region.data_rows)))
            self.db.execute("DELETE FROM nas_columns WHERE table_id=?", (tid,))
            self.db.execute("DELETE FROM nas_cells WHERE table_id=?", (tid,))
            self.db.executemany("INSERT INTO nas_columns VALUES (?,?,?,?,?)",
                                [(tid, c.index, c.header, c.unit, c.type) for c in region.columns])
            self.db.executemany("INSERT INTO nas_cells VALUES (?,?,?,?,?,?,?,?)",
                                [(tid, c.row, c.col, c.header, json.dumps(c.value, ensure_ascii=False), c.type, c.unit,
                                  c.formula) for c in cells])
        return tid

    def cells(self, table_id):
        return [Cell(r, c, h, json.loads(v), t, u, f) for r, c, h, v, t, u, f in self.db.execute(
            "SELECT row, col, header, value_json, type, unit, formula FROM nas_cells WHERE table_id=? ORDER BY row, col",
            (table_id,))]

    def count_tables(self):
        return self.db.execute("SELECT COUNT(*) FROM nas_tables").fetchone()[0]

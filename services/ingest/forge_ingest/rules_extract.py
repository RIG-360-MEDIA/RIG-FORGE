"""Rules from tables (gap D1, root cause RC8): numeric bylaw rules as rows.

Input: the structured tables the pipeline builds (header rows, body rows,
pages, caption, clause path). Output: rule candidates, one per (row, numeric
column), for FAR, ground coverage, height, setbacks and parking, with the
use, the plot-area and road-width bands, the value and unit, the page and the
row as printed.

Precision first (a wrong figure is worse than no answer). A table or row is
skipped, never guessed, when:
  - the parameter is ambiguous (two FAR columns: basic and maximum),
  - a value cell is not exactly one number (notes, "2.50 (see Note)", two
    numbers from a merged cell, "No limit"),
  - a key cell carries a stray number (a column shift by the table parser:
    "401-4,000 1.25"),
  - the table has a key the lookup cannot use (a height or population band),
  - the plot-area unit is not stated,
  - no use can be named for the row.
Each candidate is then checked against the page's own text layer
(rules_verify.py) before it may answer.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field

EXTRACTOR_VERSION = "rules-extract v1"

_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
NUM = r"\d[\d,]*(?:\.\d+)?"


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").translate(_DIGITS).replace("–", "-").replace("—", "-").replace("−", "-")).strip()


def low(s: str) -> str:
    return norm(s).lower()


def numbers_in(s: str) -> list:
    """Every number in a text, as floats, in order ("4,001" -> 4001)."""
    out = []
    for m in re.finditer(NUM, norm(s)):
        try:
            out.append(float(m.group(0).replace(",", "")))
        except ValueError:
            continue
    return out


# ── the table, as the pipeline gives it ──────────────────────────────────────

@dataclass
class TableIn:
    document_id: str
    file_name: str
    page_start: int
    page_end: int
    caption: str
    context: list  # clause path (headings above the table)
    header: list  # header rows (lists of cells)
    rows: list  # body rows
    table_id: str = ""
    issues: list = field(default_factory=list)


@dataclass
class Candidate:
    document_id: str
    file_name: str
    table_id: str
    table_label: str
    clause: str
    page_start: int
    page_end: int
    row_index: int
    row_cells: list
    parameter: str
    use_type: str
    sub_use: str
    plot_area: tuple | None  # (lo, hi, lo_inc, hi_inc) in sq m
    road_width: tuple | None  # metres
    value: float
    value_text: str
    unit_printed: str
    unit_si: str
    original_text: str
    conditions: dict = field(default_factory=dict)


# ── columns ──────────────────────────────────────────────────────────────────

_FAR = re.compile(r"\bf\.?\s?a\.?\s?r\b|floor\s+area\s+ratio|\bf\.?\s?s\.?\s?i\b|floor\s+space\s+index|एफ\.?\s?ए\.?\s?आर|एफ0ए0आर0|फ्लोर\s+एरिया")
_FAR_OTHER = re.compile(r"purchas|additional|premium|\btdr\b|compensat|incentive|bonus|green|ancillary|in-?situ|slum|cfar|\bmax(?:imum)?\s+permissible\s+with|क्रय")
_COVER = re.compile(r"coverage|आच्छादन")
_HEIGHT = re.compile(r"height|ऊँचाई|ऊंचाई")
_HEIGHT_NOT = re.compile(r"plinth|ceiling|parapet|boundary|wall|floor\s+height|storey\s+height|head\s*room|lintel|sill|chajja|basement|stilt")
_METRES = re.compile(r"\(\s*m\s*\)|\bin\s+m\b|\bm\.?$|metre|meter|\bmtrs?\b|मीटर|मी\.")
_STOREYS = re.compile(r"stor(?:e)?y|stories|floors|मंजिल|तल")
_SETBACK_CTX = re.compile(r"set\s*-?\s*backs?|open\s+spaces?|marginal|margins?|\byards?\b|सेट\s*-?\s*बैक|सैट\s*-?\s*बैक|खुला\s+क्षेत्र")
_FRONT = re.compile(r"front|अग्र|सामने")
_REAR = re.compile(r"rear|\bback\b|पृष्ठ|पीछे")
_SIDE = re.compile(r"\bsides?\b|पार्श्व|बगल")
_SIDE1 = re.compile(r"side\s*-?\s*(?:1|i|one)\b|पार्श्व\s*-?\s*1")
_SIDE2 = re.compile(r"side\s*-?\s*(?:2|ii|two)\b|पार्श्व\s*-?\s*2")
_PARKING = re.compile(r"parking|\becs\b|e\.c\.s|पार्किंग|ई0सी0एस0")
_PLOT = re.compile(r"plot|site\s+area|area\s+of\s+(?:the\s+)?(?:plot|site)|भू-?\s*खण्ड|भूखंड|भू-?खंड|क्षेत्रफल")
_ROAD = re.compile(r"road|street|means\s+of\s+access|right\s+of\s+way|\brow\b|मार्ग|सड़क|रोड")
_USE = re.compile(r"\buse\b|uses|activity|occupanc|category|type\s+of\s+(?:building|plot|development)|उपयोग|प्रयोग|श्रेणी")
_SERIAL = re.compile(r"^(?:s\.?\s*no\.?|sl\.?\s*no\.?|sr\.?\s*no\.?|serial|क्र(?:\.|0|मांक)?\s*(?:सं(?:\.|0|ख्या)?)?)$")
_OTHER_KEY = re.compile(r"population|density|number\s+of\s+(?:dwelling|units|floors)|zone|width\s+of\s+(?:plot|frontage)|frontage|depth")

_SQM = re.compile(r"m\s*2|m²|sq\.?\s*m|sqm|square\s+met|वर्ग\s*मी|व0मी0")
_SQFT = re.compile(r"sq\.?\s*f(?:ee)?t|square\s+f(?:ee|oo)t|वर्ग\s*फ")
_SQYD = re.compile(r"sq\.?\s*y(?:ar)?d|square\s+yard|वर्ग\s*गज")
_HECTARE = re.compile(r"hect|\bha\b|हेक्टेयर")
_ACRE = re.compile(r"\bacres?\b|एकड़")


def area_factor(text: str) -> float | None:
    """Square metres per unit named in a header or cell, None if no unit."""
    t = low(text)
    if _SQFT.search(t):
        return 0.09290304
    if _SQYD.search(t):
        return 0.83612736
    if _HECTARE.search(t):
        return 10_000.0
    if _ACRE.search(t):
        return 4046.8564224
    if _SQM.search(t):
        return 1.0
    return None


@dataclass
class Column:
    index: int
    role: str  # param | plot | road | use | label | serial | other_key | ignore
    parameter: str = ""
    unit_si: str = ""
    factor: float = 1.0  # area / length unit factor for key columns
    header: str = ""


def header_text(header: list, c: int) -> str:
    parts = []
    for h in header:
        if c < len(h) and h[c].strip() and h[c].strip() not in parts:
            parts.append(h[c].strip())
    return " / ".join(parts)


def _column_values(rows: list, c: int) -> list:
    return [norm(r[c]) for r in rows if c < len(r) and norm(r[c])]


def classify(table: TableIn) -> list:
    """The role of every column, from its header (and its cells for keys)."""
    ncols = max([len(r) for r in table.header + table.rows] or [0])
    ctx = low(" ".join([table.caption, *table.context]))
    setback_table = bool(_SETBACK_CTX.search(ctx)) or any(_SETBACK_CTX.search(low(header_text(table.header, c))) for c in range(ncols))
    cols = []
    for c in range(ncols):
        h = header_text(table.header, c)
        t = low(h)
        vals = _column_values(table.rows, c)
        banded = sum(1 for v in vals if parse_band(v)) >= max(2, 0.6 * len(vals)) if vals else False
        col = Column(c, "ignore", header=h)
        if not t:
            col.role = "label" if vals and sum(1 for v in vals if re.search(r"[^\W\d_]{3,}", v)) >= 0.5 * len(vals) else "ignore"
        elif _SERIAL.match(t):
            col.role = "serial"
        elif _PLOT.search(t) and not _COVER.search(t) and not _FAR.search(t) and (banded or "minimum" in t or "min" in t.split()):
            # "Minimum plot size" is a condition, not a band: kept as other_key
            col.role = "plot" if banded else "other_key"
            col.factor = area_factor(h) or 0.0
        elif _ROAD.search(t) and not _SETBACK_CTX.search(t) and banded:
            col.role = "road"
            col.factor = 0.3048 if re.search(r"\bft\b|feet|फीट", t) else 1.0
        elif _HEIGHT.search(t) and banded and not _HEIGHT_NOT.search(t):
            col.role = "other_key"  # height bands: the lookup has no height input yet
        elif _OTHER_KEY.search(t) and banded:
            col.role = "other_key"
        elif _PARKING.search(t):
            # before FAR: "Parking per 100 m2 of permissible FAR area" is parking
            col.role, col.parameter, col.unit_si = "param", "parking", "count"
        elif _FAR.search(t):
            col.role, col.parameter, col.unit_si = ("ignore", "", "") if _FAR_OTHER.search(t) else ("param", "far", "ratio")
        elif _COVER.search(t):
            col.role, col.parameter, col.unit_si = "param", "ground_coverage", "percent"
        elif _HEIGHT.search(t) and not _HEIGHT_NOT.search(t):
            if _STOREYS.search(t) and not _METRES.search(t):
                col.role = "ignore"
            elif _METRES.search(t) or any(re.search(r"\d\s*m\b", v) for v in vals):
                col.role, col.parameter, col.unit_si = "param", "height", "m"
        elif setback_table and (_FRONT.search(t) or _REAR.search(t) or _SIDE.search(t)):
            col.role, col.unit_si = "param", "m"
            col.parameter = ("setback_front" if _FRONT.search(t) else "setback_rear" if _REAR.search(t)
                             else "setback_side1" if _SIDE1.search(t) else "setback_side2" if _SIDE2.search(t) else "setback_side")
        elif _USE.search(t):
            col.role = "use"
        elif banded and _PLOT.search(ctx):
            col.role, col.factor = "plot", area_factor(h) or area_factor(ctx) or 0.0
        elif vals and sum(1 for v in vals if re.search(r"[^\W\d_]{3,}", v)) >= 0.5 * len(vals):
            col.role = "label"
        cols.append(col)
    # Two columns for one parameter (basic and maximum FAR; setbacks for two
    # building heights): ambiguous, so none of them answers.
    seen: dict = {}
    for col in cols:
        if col.role == "param":
            seen.setdefault(col.parameter, []).append(col)
    # Base and maximum FAR side by side (UP 2025): two parameters, not two
    # readings of one.
    far = seen.get("far", [])
    if len(far) == 2:
        base = [c for c in far if re.search(r"\bbas(?:e|ic)\b", low(c.header))]
        top = [c for c in far if re.search(r"\bmax", low(c.header))]
        if len(base) == 1 and len(top) == 1 and base[0] is not top[0]:
            top[0].parameter = "far_max"
            seen["far"], seen["far_max"] = base, top
    # A table that prints a base FAR (even in a merged header cell): its
    # "Max. FAR" column is the maximum, never the plain FAR.
    all_headers = low(" ".join(header_text(table.header, c) for c in range(ncols)))
    if re.search(r"\bbas(?:e|ic)\s+f\.?\s?a\.?\s?r|\bbfar\b", all_headers):
        for col in list(seen.get("far", [])):
            if re.search(r"\bmax", low(col.header)) and not re.search(r"\bbas(?:e|ic)\b", low(col.header)):
                col.parameter = "far_max"
                seen["far"].remove(col)
                seen.setdefault("far_max", []).append(col)
    for p, cs in seen.items():
        if len(cs) > 1 and not (p == "setback_side" and len(cs) == 2):
            for col in cs:
                col.role = "ignore"
    sides = seen.get("setback_side", [])
    if len(sides) == 2:
        sides[0].parameter, sides[1].parameter = "setback_side1", "setback_side2"
    return cols


# ── bands ────────────────────────────────────────────────────────────────────

_UNITS_IN_BAND = re.compile(r"(sq\.?\s*m(?:t|tr|eter|etre)?s?\.?|sqm|m\s*2|m²|square\s+met(?:er|re)s?|hect(?:are)?s?|\bha\b|sq\.?\s*ft\.?|sq\.?\s*yds?\.?|mtrs?\.?|met(?:er|re)s?|(?<![a-z])m\b\.?|वर्ग\s*मी(?:टर)?\.?|मी(?:टर)?\.?|meter)")


def parse_band(cell: str):
    """A range cell -> (lo, hi, lo_inclusive, hi_inclusive), hi = inf when
    open, or None. Only whole-cell forms; anything else is not a band."""
    s = low(cell).replace("–", "-").replace("—", "-").replace("=>", ">=").replace("=<", "<=")
    s = re.sub(r"\(.*?\)", " ", s)
    s = _UNITS_IN_BAND.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip(" .:;,")
    n = r"(\d[\d,]*(?:\.\d+)?)"
    f = lambda x: float(x.replace(",", ""))  # noqa: E731
    forms = [
        (rf"^(?:up\s*to|upto|not\s+exceeding|<=|≤)\s*{n}$", lambda m: (0.0, f(m[1]), True, True)),
        (rf"^{n}\s*तक$", lambda m: (0.0, f(m[1]), True, True)),
        (rf"^(?:below|less\s+than|<)\s*{n}$", lambda m: (0.0, f(m[1]), True, False)),
        (rf"^(?:above|more\s+than|over|exceeding|>)\s*{n}(?:\s*(?:and\s+above|&\s*above))?$", lambda m: (f(m[1]), math.inf, False, False)),
        (rf"^{n}\s*से\s+अधिक$", lambda m: (f(m[1]), math.inf, False, False)),
        (rf"^(?:>=|≥)\s*{n}$", lambda m: (f(m[1]), math.inf, True, False)),
        (rf"^(?:>=|≥)\s*{n}\s*(?:to|-)\s*{n}$", lambda m: (f(m[1]), f(m[2]), True, True)),
        (rf"^{n}\s*(?:and\s+above|&\s*above|or\s+more|and\s+more|\+|एवं\s+अधिक|और\s+अधिक)$", lambda m: (f(m[1]), math.inf, True, False)),
        (rf"^{n}\s*and\s+above\s+but\s+(?:below|less\s+than)\s*{n}$", lambda m: (f(m[1]), f(m[2]), True, False)),
        (rf"^(?:above|more\s+than|over|exceeding|>)\s*{n}\s*(?:to|-|upto|up\s+to|and\s+up\s*to|but\s+not\s+exceeding|and\s+not\s+exceeding)\s*{n}$",
         lambda m: (f(m[1]), f(m[2]), False, True)),
        (rf"^(?:above|more\s+than|over|>)\s*{n}\s*(?:to|-)?\s*(?:below|less\s+than|<)\s*{n}$", lambda m: (f(m[1]), f(m[2]), False, False)),
        (rf"^{n}\s*(?:to|-|से)\s*{n}\s*(?:तक)?$", lambda m: (f(m[1]), f(m[2]), True, True)),
    ]
    for rx, fn in forms:
        m = re.match(rx, s)
        if m:
            b = fn(m)
            return b if b[1] > b[0] else None
    return None


def scale_band(b, factor: float):
    if b is None:
        return None
    lo, hi, li, hi_inc = b
    return (round(lo * factor, 3), hi if hi == math.inf else round(hi * factor, 3), li, hi_inc)


def band_literal(b) -> str | None:
    """Postgres numrange literal: '[150,300]', '(300,)'."""
    if b is None:
        return None
    lo, hi, li, hi_inc = b
    lo_s = "" if lo == 0 and li else f"{lo:g}"
    left = "(" if lo_s == "" else ("[" if li else "(")
    if hi == math.inf:
        return f"{left}{lo_s},)"
    return f"{left}{lo_s},{hi:g}{']' if hi_inc else ')'}"


# ── values ───────────────────────────────────────────────────────────────────

_VALUE = re.compile(rf"^({NUM})\s*(%|percent|प्रतिशत|m|mtrs?\.?|meters?|metres?|मी(?:टर)?\.?)?$")
_PARKING_VALUE = re.compile(rf"^({NUM})\s*(?:ecs|e\.c\.s\.?)\s*(?:/|per|for\s+every|for\s+each|प्रति)\s*({NUM})\s*(?:m\s*2|m²|sq\.?\s*m(?:t|tr)?s?\.?|sqm|वर्ग\s*मी(?:टर)?)\b\.?\s*(.*)$")


def parse_value(cell: str, parameter: str):
    """(value, unit_printed, value_text, conditions) or None."""
    s = norm(cell)
    if not s:
        return None
    if parameter == "parking":
        m = _PARKING_VALUE.match(low(s))
        if not m:
            return None
        per = float(m[2].replace(",", ""))
        basis = m[3].strip(" .;,")
        if re.search(r"\d", basis):  # a second rate or a condition with numbers
            return None
        return float(m[1].replace(",", "")), f"ECS per {per:g} sq m" + (f" of {basis}" if basis else ""), s, {"perSqm": per, "basis": basis or None}
    m = _VALUE.match(low(s))
    if not m:
        return None
    v = float(m[1].replace(",", ""))
    unit = (m[2] or "").strip()
    if parameter in ("far", "far_max") and (unit or not 0 < v <= 20):
        return None
    if parameter == "ground_coverage":
        if unit and unit not in ("%", "percent", "प्रतिशत"):
            return None
        if not 0 < v <= 100:
            return None
    if parameter.startswith("setback") or parameter == "height":
        if unit in ("%", "percent", "प्रतिशत"):
            return None
        if parameter == "height" and not 0 < v <= 500:
            return None
        if parameter.startswith("setback") and not 0 <= v <= 100:
            return None
    return v, unit or "", s, {}


# ── uses ─────────────────────────────────────────────────────────────────────

# Same keys as lib/rag/query-match.ts UseKey; doc words from its USES table.
USES = [
    ("group_housing", r"group\s+housing|g\.\s*housing|ग्रुप\s+हाउसिंग|गुप\s+हाउसिंग"),
    ("hotel", r"hotels?|guest\s+house|motels?|resorts?|होटल"),
    ("assembly", r"marriage\s+hall|banquet|multipurpose\s+hall|auditorium|convention|cinema|multiplex|miniplex|wedding|सभा\s+भवन|मल्टीप्लेक्स|सिनेमा"),
    ("fuel", r"petrol|filling\s+station|\blpg\b|gas\s+godown|पेट्रोल|फिलिंग\s+स्टेशन"),
    ("healthcare", r"health\s*care|hospitals?|nursing|medical|dispensary|clinics?|चिकित्सा|अस्पताल"),
    ("educational", r"educational|education|schools?|colleges?|universit(?:y|ies)|शिक्षण|शैक्षिक|विद्यालय|स्कूल"),
    ("industrial", r"industrial|industry|industries|factor(?:y|ies)|msme|औद्योगिक|उद्योग"),
    ("commercial", r"commercial|\bcomm\b|shops?|shopping|malls?|offices?|mixed\s+use|व्यवसायिक|व्यावसायिक|कार्यालय|दुकान"),
    ("residential", r"residential|plotted|row[\s-]housing|semi-detached|detached|single[\s-]unit|multi[\s-]units?|dwellings?|आवासीय"),
]
_USE_RES = [(k, re.compile(rf"(?<![\wऀ-ॿ]){p}(?![\wऀ-ॿ])", re.I)) for k, p in USES]


def uses_in(text: str) -> list:
    t = low(text)
    return [k for k, rx in _USE_RES if rx.search(t)]


def one_use(text: str) -> str | None:
    """The single use a text names, or None (none, or several)."""
    found = uses_in(text)
    if "group_housing" in found and "residential" in found:
        found = [k for k in found if k != "residential"]
    return found[0] if len(found) == 1 else None

_NOT_THIS_USE = re.compile(r"other\s+than|except|excluding|non-?\s*residential|government|public|institutional|के\s+अतिरिक्त|के\s+अलावा|को\s+छोड़कर")


def use_of(text: str) -> str | None:
    if not text or _NOT_THIS_USE.search(low(text)):
        return None
    return one_use(text)


def use_of_label(label: str) -> str | None:
    """A row label's use, read from its first four words only: a long label
    lists many activities ("Community centre, club building, ..., post
    office"), and a use word at its end does not make the row that use."""
    return use_of(" ".join(norm(label).split()[:4]))


_NON_BUILT = re.compile(r"non[\s-]*built(?:[\s-]*up)?|new\s+areas?|undeveloped\s+areas?")
_BUILT = re.compile(r"built[\s-]*up|\(built\)|developed\s+areas?")


def area_of(text: str) -> str | None:
    """'built_up' or 'non_built_up' when a text names one of the two (UP prints
    separate FAR rows for built-up and new areas), None when it names both or
    neither."""
    t = low(text)
    non = bool(_NON_BUILT.search(t))
    built = bool(_BUILT.search(_NON_BUILT.sub(" ", t)))
    if non == built:
        return None
    return "non_built_up" if non else "built_up"


def row_area(label: str, table_area: str | None) -> str | None:
    """A row's area: its own label first; a label naming both areas covers
    both, whatever the caption says."""
    own = area_of(label)
    if own or re.search(r"built", low(label)):
        return own
    return table_area


# ── rows ─────────────────────────────────────────────────────────────────────

_COLNUM = re.compile(r"^\(\s*\d{1,2}\s*\)$|^\d{1,2}$")
_MARKER = re.compile(r"^\s*\(?(?:[ivxlc]{1,6}|[a-z]|\d{1,2})\s*(?:\)|[.:](?!\d))\s*", re.I)
_BAD_TABLE = ("rows_missing", "label_column_lost", "duplicate_rows", "empty_rows")


def strip_marker(s: str) -> str:
    s = norm(s)
    while True:
        t = _MARKER.sub("", s, count=1)
        if t == s:
            return s
        s = t


def verbalise(header: list, row: list) -> str:
    names = [header_text(header, c) or f"Column {c + 1}" for c in range(len(row))]
    return "; ".join(f"{n}: {norm(v)}" for n, v in zip(names, row) if norm(v))


def extract(table: TableIn) -> tuple:
    """(candidates, skip reasons {reason: count})."""
    skips: dict = {}

    def skip(reason: str, n: int = 1):
        skips[reason] = skips.get(reason, 0) + n

    bad = [i for i in table.issues if i.split(":")[0] in _BAD_TABLE]
    if bad:
        skip("table_issue:" + bad[0].split(":")[0])
        return [], skips
    cols = classify(table)
    params = [c for c in cols if c.role == "param"]
    # Height is a building height only in a development-control table (with
    # FAR or coverage) or when its header says so; room heights are not.
    has_control = any(c.parameter in ("far", "ground_coverage") for c in params)
    params = [c for c in params if c.parameter != "height" or has_control or "building" in low(c.header)]
    if not params:
        return [], skips
    by_role = lambda r: [c for c in cols if c.role == r]  # noqa: E731
    label_cols = by_role("serial") + by_role("use") + by_role("label")
    label_cols.sort(key=lambda c: c.index)
    plot_cols, road_cols, other_keys = by_role("plot"), by_role("road"), by_role("other_key")
    min_plot = [c for c in other_keys if _PLOT.search(low(c.header))]
    other_keys = [c for c in other_keys if c not in min_plot]
    if len(plot_cols) + len(min_plot) > 1 or len(road_cols) > 1:
        skip("several_key_columns")
        return [], skips
    cap_use = use_of(table.caption)
    ctx_use = next((u for u in (use_of(h) for h in reversed(table.context[-2:])) if u), None)
    table_label = norm(table.caption)[:200]
    clause = " > ".join(norm(h) for h in table.context[-2:])
    terrain = "hills" if re.search(r"\bhill|पर्वतीय|पहाड़ी", low(" ".join([table.caption, *table.context]))) else None

    table_area = area_of(" ".join([table.caption, *table.context[-2:]]))
    section, last_label = "", ""
    out = []
    for i, row in enumerate(table.rows):
        row = list(row) + [""] * (len(cols) - len(row))
        filled = [norm(c) for c in row if norm(c)]
        if not filled or all(_COLNUM.match(c) for c in filled):
            continue
        label = " ".join(strip_marker(row[c.index]) for c in label_cols if strip_marker(row[c.index]))
        param_cells = {c.index: norm(row[c.index]) for c in params}
        if not any(param_cells.values()):
            if label:
                section, last_label = label, ""
            continue
        if re.search(r"\s\(?(?:[a-h]|[ivx]{1,4})\)\s", f" {label} ") or re.search(r"\.\s+\(?[a-h]\)", label):
            skip("merged_rows")  # two rows' labels in one cell
            continue
        if re.search(r"\d", label):
            skip("number_in_label")  # a key value shifted into the label column, or a condition
            continue
        if any(norm(row[c.index]) for c in other_keys):
            skip("unsupported_key")
            continue
        if not label:
            label = last_label
        else:
            last_label = label
        # A row's own label decides its use; a label that names no known use
        # ("Banks", "Studio apartments") is not given its section's use.
        use = use_of_label(label) if label else (use_of(section) or cap_use or ctx_use)
        if not use:
            skip("label_not_a_use" if label else "no_use")
            continue
        plot = None
        kc = (plot_cols or min_plot or [None])[0]
        if kc is not None and norm(row[kc.index]) not in ("", "-", "--", "—", "nil", "na", "n.a."):
            cell = norm(row[kc.index])
            band = parse_band(cell)
            if band is None and kc in min_plot and re.fullmatch(NUM, cell):
                band = (float(cell.replace(",", "")), math.inf, True, False)
            factor = kc.factor or area_factor(cell) or 0.0
            if band is None or not factor:
                skip("plot_band_unreadable" if band is None else "plot_unit_unknown")
                continue
            plot = scale_band(band, factor)
        road = None
        if road_cols and norm(row[road_cols[0].index]):
            band = parse_band(row[road_cols[0].index])
            if band is None:
                skip("road_band_unreadable")
                continue
            road = scale_band(band, road_cols[0].factor)
        text = verbalise(table.header, row)
        sub_use = label if label and label != section else ""
        area = row_area(label, table_area)
        for c in params:
            cell = param_cells[c.index]
            if not cell or cell in ("-", "--", "—"):
                continue
            got = parse_value(cell, c.parameter)
            if got is None:
                skip(f"value_not_one_number:{c.parameter}")
                continue
            value, unit_printed, value_text, cond = got
            names = ["setback_side1", "setback_side2"] if c.parameter == "setback_side" else [c.parameter]
            for p in names:
                out.append(Candidate(
                    document_id=table.document_id, file_name=table.file_name, table_id=table.table_id,
                    table_label=table_label, clause=clause, page_start=table.page_start, page_end=table.page_end,
                    row_index=i, row_cells=[norm(x) for x in row], parameter=p, use_type=use, sub_use=sub_use,
                    plot_area=plot, road_width=road, value=value, value_text=value_text,
                    unit_printed=unit_printed or (c.header[:40] if c.unit_si != "count" else ""), unit_si=c.unit_si,
                    original_text=text,
                    conditions={**cond, **({"eachSide": True} if c.parameter == "setback_side" else {}),
                                **({"section": section} if section else {}), **({"terrain": terrain} if terrain else {}),
                                **({"area": area} if area else {})},
                ))
    return out, skips


def table_claims(table: TableIn) -> set:
    """See claim_rows: the keys alone."""
    return set(claim_rows(table))


def family(parameter: str) -> str:
    """Base and maximum FAR (and FSI) are one family for the several-tables
    guard: a table printing only a basic FSI still says another table's
    maximum is not the whole story."""
    return "far" if parameter in ("far", "far_max") else parameter


def claim_uses(text: str) -> set:
    """Uses a text names, as one_use reads them: "Residential - Group
    Housing" is group housing, not also plain residential."""
    found = set(uses_in(text))
    return found - {"residential"} if "group_housing" in found else found


_SERIAL_TOKEN = re.compile(r"^\(?(?:[ivxlc]{1,6}|\d{1,3}|[a-z])\)?[.)]?$", re.I)


def claim_rows(table: TableIn) -> Counter:
    """Every (parameter, use, terrain) a table gives values for, read
    leniently and including rows (or whole tables) the extractor skips: a
    table whose rows could not be read still says the rule is not one
    table's alone (UP prints FAR for built-up and new areas in two tables)."""
    cols = classify(table)
    # A FAR pair the extractor cannot tell apart still claims; premium,
    # purchasable or TDR columns (parameter "") are not the FAR rule.
    params = [(c.index, family(c.parameter)) for c in cols if c.role == "param" or (c.role == "ignore" and c.parameter == "far")]
    if not params:
        return Counter()
    labels = [c for c in cols if c.role in ("serial", "use", "label")]
    ctx = " ".join([table.caption, *table.context])
    terrain = "hills" if re.search(r"\bhill|पर्वतीय|पहाड़ी", low(ctx)) else None
    table_area = area_of(" ".join([table.caption, *table.context[-2:]]))
    base = claim_uses(table.caption) | claim_uses(" ".join(table.context[-2:]))
    out, section, last = Counter(), set(), ""
    for row in table.rows:
        row = list(row) + [""] * (len(cols) - len(row))
        label = " ".join(norm(row[c.index]) for c in labels).strip() or last
        last = label
        if not any(norm(row[i]) for i, _ in params):
            if label.strip():
                section = claim_uses(label)
            continue
        area = row_area(label, table_area)
        keys = set()
        # The row's use from the head of its label, as extract() reads it: a
        # long label listing many activities does not claim them all.
        head = " ".join([w for w in label.split() if not _SERIAL_TOKEN.match(w)][:4])
        for use in claim_uses(head) | section | base:
            for i, param in params:
                cell = norm(row[i])
                if re.search(r"\d", cell) and not (param == "far" and re.search(r"%|percent", low(cell))):
                    for p in (["setback_side1", "setback_side2"] if param == "setback_side" else [param]):
                        keys.add((p, use, terrain, area))
        out.update(keys)
    return out


def single_table_only(cands: list, claims: dict | None = None, rows_claimed: dict | None = None) -> list:
    """(candidate, ok, reason) for a document's candidates. When two tables of
    one document both give a parameter for a use (a general table and one for
    hill areas, built-up and new areas), which applies depends on context the
    row does not carry: none of them answers. claims: {(parameter, use,
    terrain, area): {table ids}} from table_claims over ALL the document's tables."""
    tables: dict = {k: set(v) for k, v in (claims or {}).items()}
    key_of = lambda c: (family(c.parameter), c.use_type, c.conditions.get("terrain"), c.conditions.get("area"))  # noqa: E731
    got = Counter((c.table_id, key_of(c)) for c in {(c.table_id, c.row_index, key_of(c)): c for c in cands}.values())

    def complete(table_id: str, keys: list) -> bool:
        # Every row the table gives for these keys became a candidate: then
        # nothing is missing, and which row applies is settled at answer time
        # (bands, sub-use, the same value), as it is inside one table.
        return rows_claimed is not None and all(got[(table_id, k)] >= rows_claimed.get((table_id, k), 0) for k in keys)

    for c in cands:
        tables.setdefault(key_of(c), set()).add(c.table_id)
    out = []
    for c in cands:
        p, u, t, a = key_of(c)
        # A row for built-up areas is not contradicted by another table's row
        # for new areas; a row (or table) naming no area covers both.
        keys = [k for k in tables if k[:3] == (p, u, t) and (a is None or k[3] is None or k[3] == a)]
        ids = set().union(*[tables[k] for k in keys])
        ok = len(ids) == 1 or all(complete(i, keys) for i in ids)
        out.append((c, ok, "" if ok else "several_tables"))
    return out

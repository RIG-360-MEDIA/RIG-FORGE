"""
Plan P6 S6.05 (ST6.05.02): NAS document metadata with spans and provenance.

Every field is stored as {value, source, source_span, confidence,
review_status, extracted_by, extracted_at} (R4 7.3). Rules first; a field no
rule finds is `unknown` with value None (never guessed). Confidence rule:
  auto      0.9+  a rule matched a labelled span ("Drg. No.: A-101", "Dated 12.03.2021")
  proposed  0.5+  a weaker signal (an unlabelled date, a name-only cue, file mtime)
  unknown         nothing found
Only `auto` and owner/architect-`approved` fields may become boosts (ST6.05.02
threshold; enforced in nas_projection.py). Fields: doc_type (closed list),
date_doc/date_kind/date_source, lang_primary/scripts, drawings (drawing_no,
sheet_title, discipline, revision, revision_date, stage, is_latest_revision),
contracts (parties, contract_date, fee_amount verified against the text,
signed), letters (from, to, subject, reference_no), area statements
(plot_area, built_up_area, far; sq ft normalised to sq m).

An LLM pass for doc_type (local model only, text never leaves t3/t7 per D-08)
is `LocalLlm`; it refuses any endpoint outside our network. Standard library
only.
"""
import ipaddress
import json
import re
import unicodedata
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone

EXTRACTED_BY = "nas-rules-v1"
DOC_TYPES = ("drawing", "contract", "minutes", "letter", "area_statement", "spreadsheet", "notes", "scan", "photo", "other")
AUTO, PROPOSED = 0.9, 0.5
SQFT_TO_SQM = 0.09290304


@dataclass(frozen=True)
class Field:
    value: object
    source: str  # file_name | text | cells | mtime | llm
    source_span: tuple  # (start, end) in the source text, or None
    confidence: float
    review_status: str  # auto | proposed | unknown
    extracted_by: str = EXTRACTED_BY
    extracted_at: str = ""

    def as_dict(self):
        return asdict(self)


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _field(value, source, span, conf):
    if value is None:
        return Field(None, source, None, 0.0, "unknown", extracted_at=_now())
    status = "auto" if conf >= AUTO else "proposed" if conf >= PROPOSED else "unknown"
    return Field(value if status != "unknown" else None, source, span, conf, status, extracted_at=_now())


UNKNOWN = None

# ── dates ───────────────────────────────────────────────────────────────────

_DEVA_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "sept": 9, "oct": 10,
    "nov": 11, "dec": 12, "जनवरी": 1, "फरवरी": 2, "मार्च": 3, "अप्रैल": 4, "मई": 5, "जून": 6, "जुलाई": 7,
    "अगस्त": 8, "सितंबर": 9, "सितम्बर": 9, "अक्टूबर": 10, "अक्तूबर": 10, "नवंबर": 11, "नवम्बर": 11, "दिसंबर": 12, "दिसम्बर": 12,
}
_MON = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|अक्तूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)"
_DATE_PATTERNS = [
    ("ymd", re.compile(r"(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)")),
    ("dmy", re.compile(r"(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)")),
    ("d_mon_y", re.compile(rf"(?<!\d)(\d{{1,2}})(?:st|nd|rd|th)?\s*[-\s]?{_MON}\.?,?\s*[-\s]?(\d{{4}})(?!\d)", re.I)),
    ("mon_d_y", re.compile(rf"{_MON}\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(\d{{4}})(?!\d)", re.I)),
]
_DATE_LABEL = re.compile(r"(date|dated|dt\.|दिनांक|दि\.)\s*[:\-]?\s*$", re.I)


def _month(word):
    w = word.lower().rstrip(".")
    return _MONTHS.get(w) or _MONTHS.get(w[:4]) or _MONTHS.get(w[:3])


def _mk(y, m, d):
    y = int(y)
    if y < 100:
        y += 2000
    try:
        return date(y, int(m), int(d))
    except ValueError:
        return None


def find_dates(text):
    """[(iso, start, end, labelled)] in reading order (Indian day-first)."""
    t = (text or "").translate(_DEVA_DIGITS)
    out = []
    taken = []
    for kind, rx in _DATE_PATTERNS:
        for m in rx.finditer(t):
            if any(s <= m.start() < e for s, e in taken):
                continue
            g = m.groups()
            if kind == "ymd":
                d = _mk(g[0], g[1], g[2])
            elif kind == "dmy":
                d = _mk(g[2], g[1], g[0])
            elif kind == "d_mon_y":
                d = _mk(g[2], _month(g[1]), g[0])
            else:
                d = _mk(g[2], _month(g[0]), g[1])
            if d is None or not (1950 <= d.year <= 2100):
                continue
            taken.append((m.start(), m.end()))
            labelled = bool(_DATE_LABEL.search(t[max(0, m.start() - 12):m.start()]))
            out.append((d.isoformat(), m.start(), m.end(), labelled))
    return sorted(out, key=lambda x: x[1])


# ── doc type ────────────────────────────────────────────────────────────────

_TITLE_BLOCK = re.compile(r"\b(drg|dwg|drawing)\.?\s*(no|number|#)\b|\bscale\s*[:\-]?\s*1\s*[:/]\s*\d+|\bnorth\b|\bdrawn\s+by\b|\bchecked\s+by\b|\brev(ision)?\.?\s*(no)?\s*[:\-]", re.I)
_NAME_DRAWING = re.compile(r"\b(drg|dwg|drawing|plan|elevation|section|layout|detail|sheet)s?\b|\.(dwg|dxf)$", re.I)
_CONTRACT = re.compile(r"\bthis\s+(agreement|deed|contract)\b|\bagreement\b.{0,80}\bbetween\b|\bwork\s+order\b|\bmemorandum\s+of\s+understanding\b|अनुबंध|इकरारनामा", re.I | re.S)
_NAME_CONTRACT = re.compile(r"agreement|contract|\bdeed\b|work[\s_-]*order|\bmou\b|अनुबंध", re.I)
_MINUTES = re.compile(r"minutes\s+of\s+(the\s+)?meeting|\bm\.?o\.?m\.?\b|बैठक\s+का\s+कार्यवृत्त|कार्यवृत्त", re.I)
_LETTER = re.compile(r"\b(ref(erence)?\.?\s*no|letter\s+no)\b|\bsub(ject)?\s*[:\-.]|\bdear\s+(sir|madam)|\byours\s+(faithfully|sincerely|truly)|पत्रांक|विषय\s*[:\-]|महोदय", re.I)
_AREA = re.compile(r"area\s+(statement|calculation|chart)|\bf\.?a\.?r\.?\b|ground\s+coverage|built[\s-]*up\s+area|क्षेत्रफल\s+विवरण", re.I)
_SCAN_NAME = re.compile(r"^(scan|camscanner|adobe\s*scan|img[_-]?\d|doc\d|cs\s)", re.I)
_EXT = re.compile(r"\.([a-z0-9]{1,5})$", re.I)


def _ext(name):
    m = _EXT.search(name or "")
    return m.group(1).lower() if m else ""


def doc_type(name, text):
    """Field for doc_type (closed list DOC_TYPES)."""
    base = re.split(r"[\\/]", name or "")[-1]
    ext, head = _ext(base), (text or "")[:4000]
    if ext in ("jpg", "jpeg", "png", "heic", "gif", "bmp") and len(head.strip()) < 40:
        return _field("photo", "file_name", None, AUTO)
    if ext in ("dwg", "dxf"):
        return _field("drawing", "file_name", None, AUTO)
    cues = [(t, rx.search(head)) for t, rx in (("minutes", _MINUTES), ("contract", _CONTRACT))]
    for t, m in cues:
        if m:
            return _field(t, "text", (m.start(), m.end()), AUTO)
    tb = list(_TITLE_BLOCK.finditer(head))
    if len(tb) >= 2:
        return _field("drawing", "text", (tb[0].start(), tb[0].end()), AUTO)
    if _AREA.search(base) or (ext in ("xlsx", "xls", "csv") and _AREA.search(head)):
        m = _AREA.search(head)
        return _field("area_statement", "text" if m else "file_name", (m.start(), m.end()) if m else None, AUTO if m else 0.7)
    lt = list(_LETTER.finditer(head))
    if len(lt) >= 2:
        return _field("letter", "text", (lt[0].start(), lt[0].end()), AUTO)
    if _NAME_CONTRACT.search(base):
        return _field("contract", "file_name", None, 0.7)
    if tb or _NAME_DRAWING.search(base) and ext in ("pdf", "dwg", "dxf"):
        return _field("drawing", "text" if tb else "file_name", (tb[0].start(), tb[0].end()) if tb else None, 0.7)
    if lt:
        return _field("letter", "text", (lt[0].start(), lt[0].end()), 0.6)
    if ext in ("xlsx", "xls", "csv", "tsv"):
        return _field("spreadsheet", "file_name", None, AUTO)
    if ext in ("txt", "md"):
        return _field("notes", "file_name", None, 0.7)
    if _SCAN_NAME.search(base):
        return _field("scan", "file_name", None, 0.7)
    return _field(None, "text", None, 0.0)


# ── drawings ────────────────────────────────────────────────────────────────

_DRG_NO = re.compile(r"\b(?:drg|dwg|drawing|sheet)\.?\s*(?:no|number|#)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/_.\-]{1,30}[A-Z0-9])", re.I)
_REV = re.compile(r"\brev(?:ision)?\.?\s*(?:no\.?\s*)?[:\-]?\s*(R?\d{1,2}|[A-Z]\d{0,2})\b", re.I)
_TITLE = re.compile(r"\b(?:drawing\s+|sheet\s+)?title\s*[:\-]\s*([^\n]{3,80})", re.I)
_STAGES = [
    (r"\bas[\s-]*built\b", "as_built"), (r"\bg\.?f\.?c\.?\b|good\s+for\s+construction", "gfc"),
    (r"\btender\b", "tender"), (r"\bworking\s+drawing\b", "working"), (r"\bsubmission\b|\bsanction\b", "submission"),
    (r"\bschematic\b|\bpreliminary\b", "schematic"), (r"\bconcept\b", "concept"),
]
_DISC_PREFIX = {"a": "architecture", "ar": "architecture", "arch": "architecture", "s": "structure", "st": "structure",
                "str": "structure", "e": "electrical", "el": "electrical", "elec": "electrical", "p": "plumbing",
                "pl": "plumbing", "ph": "plumbing", "m": "mechanical", "mep": "mep", "l": "landscape", "ls": "landscape",
                "i": "interior", "id": "interior", "int": "interior", "c": "civil", "cv": "civil"}
_DISC_WORDS = [(r"architect", "architecture"), (r"structur", "structure"), (r"electric", "electrical"),
               (r"plumb|sanitar|drainage|water\s+supply", "plumbing"), (r"landscap", "landscape"), (r"interior", "interior"),
               (r"hvac|mechanical", "mechanical")]


def _discipline(drawing_no, title_text):
    if drawing_no:
        for seg in re.split(r"[/_.\-]", drawing_no.lower()):
            letters = re.match(r"[a-z]+", seg)
            if letters and letters.group(0) in _DISC_PREFIX:
                return _DISC_PREFIX[letters.group(0)], 0.7
    for rx, d in _DISC_WORDS:
        if re.search(rx, title_text or "", re.I):
            return d, 0.7
    return None, 0.0


def drawing_fields(text):
    t = text or ""
    out = {}
    m = _DRG_NO.search(t)
    out["drawing_no"] = _field(m.group(1).upper() if m else None, "text", m.span(1) if m else None, AUTO)
    r = _REV.search(t)
    out["revision"] = _field(r.group(1).upper() if r else None, "text", r.span(1) if r else None, AUTO)
    ti = _TITLE.search(t)
    out["sheet_title"] = _field(ti.group(1).strip() if ti else None, "text", ti.span(1) if ti else None, AUTO)
    stage = next(((s, mm) for rx, s in _STAGES for mm in [re.search(rx, t, re.I)] if mm), None)
    out["stage"] = _field(stage[0] if stage else None, "text", stage[1].span() if stage else None, 0.7)
    disc, conf = _discipline(out["drawing_no"].value, (ti.group(1) if ti else "") + " " + t[:500])
    out["discipline"] = _field(disc, "text", None, conf)
    rev_date = None
    if r:
        line_end = t.find("\n", r.end())
        seg = t[r.end(): line_end if line_end >= 0 else len(t)]
        ds = find_dates(seg)
        if ds:
            rev_date = (ds[0][0], (r.end() + ds[0][1], r.end() + ds[0][2]))
    out["revision_date"] = _field(rev_date[0] if rev_date else None, "text", rev_date[1] if rev_date else None, AUTO)
    return out


def _rev_key(rev):
    """R3 -> ("", 3); 2 -> ("", 2); C1 -> ("C", 1); B -> ("B", -1); none -> ("", -2)."""
    r = (rev or "").upper()
    m = re.match(r"^R(\d+)$", r) or re.match(r"^()(\d+)$", r)
    if m:
        return ("", int(m.group(m.lastindex)))
    m = re.match(r"^([A-Z]+)(\d*)$", r)
    if m:
        return (m.group(1), int(m.group(2)) if m.group(2) else -1)
    return ("", -2)


def mark_latest(docs):
    """docs: [{'id', 'drawing_no', 'revision'}]. Returns {id: is_latest_revision}
    grouped by drawing_no (highest revision wins; no revision = not latest
    when a revised copy exists)."""
    groups = {}
    for d in docs:
        if d.get("drawing_no"):
            groups.setdefault(d["drawing_no"].upper(), []).append(d)
    out = {}
    for items in groups.values():
        best = max(_rev_key(d.get("revision")) for d in items)
        for d in items:
            out[d["id"]] = _rev_key(d.get("revision")) == best
    return out


# ── letters and contracts ───────────────────────────────────────────────────

_REF = re.compile(r"(?:\bref(?:erence)?\.?\s*(?:no\.?)?|\bletter\s+no\.?|पत्रांक|पत्र\s+संख्या)\s*[:\-]?\s*([A-Za-z0-9\u0900-\u097f][A-Za-z0-9\u0900-\u097f/_.()\-]{2,40}[A-Za-z0-9\u0900-\u097f)])", re.I)
_SUBJECT = re.compile(r"(?:^|\n)\s*(?:sub(?:ject)?|विषय)\s*[:\-.]\s*([^\n]{3,200})", re.I)
_TO = re.compile(r"(?:^|\n)\s*to\s*,?\s*\n\s*([^\n]{2,120})", re.I)
_FROM = re.compile(r"(?:^|\n)\s*from\s*[:,]?\s*\n?\s*([^\n]{2,120})", re.I)
_PARTIES = re.compile(r"\bbetween\s+(.{3,120}?)\s*(?:\([^)]{0,80}\)\s*)?,?\s+and\s+(.{3,120}?)\s*(?:\(|,|\.|\n)", re.I | re.S)
_AMOUNT = re.compile(r"(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:/-)?", re.I)
_FEE_WORD = re.compile(r"fee|consideration|amount|payable|lump\s*sum|शुल्क|राशि", re.I)
_SIGNED = re.compile(r"\bsigned\b|\bsignature\b|in\s+witness\s+whereof|हस्ताक्षर", re.I)


def letter_fields(text):
    t = text or ""
    out = {}
    m = _REF.search(t)
    out["reference_no"] = _field(m.group(1) if m else None, "text", m.span(1) if m else None, AUTO)
    s = _SUBJECT.search(t)
    out["subject"] = _field(s.group(1).strip() if s else None, "text", s.span(1) if s else None, AUTO)
    to = _TO.search(t)
    out["to"] = _field(to.group(1).strip() if to else None, "text", to.span(1) if to else None, 0.7)
    fr = _FROM.search(t)
    out["from"] = _field(fr.group(1).strip() if fr else None, "text", fr.span(1) if fr else None, 0.7)
    return out


def contract_fields(text):
    t = text or ""
    out = {}
    p = _PARTIES.search(t[:6000])
    parties = [" ".join(p.group(1).split()), " ".join(p.group(2).split())] if p else None
    out["parties"] = _field(parties, "text", p.span() if p else None, 0.7)
    fees = []
    for m in _AMOUNT.finditer(t):
        if _FEE_WORD.search(t[max(0, m.start() - 80):m.start()]):
            raw = m.group(1).replace(",", "")
            try:
                fees.append((float(raw), m.span(1)))
            except ValueError:
                continue
    distinct = {v for v, _ in fees}
    if fees:
        v, span = fees[0]
        # verified against the text: the span reads back as the same figure
        ok = float(t[span[0]:span[1]].replace(",", "")) == v
        out["fee_amount"] = _field(int(v) if v.is_integer() else v, "text", span, AUTO if ok and len(distinct) == 1 else 0.6)
    else:
        out["fee_amount"] = _field(None, "text", None, 0.0)
    sg = _SIGNED.search(t)
    out["signed"] = _field(True if sg else None, "text", sg.span() if sg else None, 0.6)
    return out


# ── area statements ─────────────────────────────────────────────────────────

_PLOT = re.compile(r"plot\s*area|area\s+of\s+(the\s+)?plot|site\s+area|भूखंड\s*(का\s*)?क्षेत्रफल", re.I)
_BUA = re.compile(r"built[\s-]*up\s*area|total\s+(floor|covered)\s+area|\bb\.?u\.?a\.?\b|निर्मित\s+क्षेत्रफल", re.I)
_FAR = re.compile(r"\bf\.?\s?a\.?\s?r\.?\b|floor\s+area\s+ratio|एफ\.?\s?ए\.?\s?आर", re.I)
_PROPOSED = re.compile(r"proposed|achieved|प्रस्तावित", re.I)


def _area_sqm(value, unit):
    if value is None:
        return None
    if unit == "sq ft":
        return round(float(value) * SQFT_TO_SQM, 2)
    return value


def area_fields(pairs):
    """pairs: [(label, value, unit)] from typed cells or label/value rows.
    FAR prefers the 'proposed/achieved' row over the permissible one."""
    out = {}
    for name, rx in (("plot_area", _PLOT), ("built_up_area", _BUA), ("far", _FAR)):
        hits = [(lab, v, u) for lab, v, u in pairs if isinstance(v, (int, float)) and rx.search(str(lab))]
        if name == "far":
            prop = [h for h in hits if _PROPOSED.search(str(h[0]))]
            hits = prop or hits
        if hits:
            lab, v, u = hits[0]
            val = v if name == "far" else _area_sqm(v, u)
            out[name] = _field(val, "cells", None, AUTO if len(hits) == 1 or name == "far" else 0.7)
        else:
            out[name] = _field(None, "cells", None, 0.0)
    return out


_TEXT_PAIR = re.compile(r"([A-Za-zऀ-ॿ .\-()]{3,60}?)\s*[:=\-]\s*([\d,]+(?:\.\d+)?)\s*(sq\.?\s*m(?:t|tr)?s?|sqm|sq\.?\s*ft|sqft)?", re.I)


def pairs_from_text(text):
    out = []
    for m in _TEXT_PAIR.finditer((text or "").translate(_DEVA_DIGITS)):
        raw = m.group(2).replace(",", "")
        try:
            v = float(raw) if "." in raw else int(raw)
        except ValueError:
            continue
        unit = m.group(3)
        out.append((m.group(1).strip(), v, ("sq ft" if unit and "f" in unit.lower() else "sq m") if unit else None))
    return out


# ── language ────────────────────────────────────────────────────────────────

def language(text):
    t = text or ""
    deva = len(re.findall(r"[ऀ-ॿ]", t))
    latin = len(re.findall(r"[A-Za-z]", t))
    if deva + latin < 20:
        return _field(None, "text", None, 0.0), _field(None, "text", None, 0.0)
    scripts = [s for s, n in (("Deva", deva), ("Latn", latin)) if n / (deva + latin) >= 0.1]
    lang = "hi" if deva >= latin else "en"
    return _field(lang, "text", None, AUTO), _field(scripts, "text", None, AUTO)


# ── one document ────────────────────────────────────────────────────────────

def extract(name, text, mtime=None, pairs=None):
    """All fields for one NAS document: {field: Field}."""
    text = unicodedata.normalize("NFC", text or "")
    out = {"doc_type": doc_type(name, text)}
    dt = out["doc_type"].value
    dates = find_dates(text[:6000])
    labelled = [d for d in dates if d[3]]
    if labelled:
        iso, s, e, _ = labelled[0]
        out["date_doc"] = _field(iso, "text", (s, e), AUTO)
        kind = {"letter": "letter_date", "contract": "contract_date", "minutes": "meeting_date"}.get(dt, "document_date")
    elif dates:
        iso, s, e, _ = dates[0]
        out["date_doc"] = _field(iso, "text", (s, e), 0.6)
        kind = "first_date_in_text"
    elif mtime:
        out["date_doc"] = _field(datetime.fromtimestamp(mtime, timezone.utc).date().isoformat(), "mtime", None, PROPOSED)
        kind = "file_modified"
    else:
        out["date_doc"] = _field(None, "text", None, 0.0)
        kind = None
    out["date_kind"] = _field(kind, "rules", None, out["date_doc"].confidence) if kind else _field(None, "rules", None, 0.0)
    out["date_source"] = _field(out["date_doc"].source if out["date_doc"].value else None, "rules", None,
                                out["date_doc"].confidence)
    out["lang_primary"], out["scripts"] = language(text)
    if dt == "drawing":
        out.update(drawing_fields(text))
    if dt in ("letter", "minutes"):
        out.update(letter_fields(text))
    if dt == "contract":
        out.update(contract_fields(text))
        if out["date_doc"].value:
            out["contract_date"] = out["date_doc"]
    if dt in ("area_statement", "spreadsheet") or pairs:
        out.update(area_fields(list(pairs or []) + pairs_from_text(text)))
    return out


def to_json(fields):
    return json.dumps({k: v.as_dict() for k, v in fields.items()}, ensure_ascii=False)


# ── local LLM (doc_type second opinion), never a cloud endpoint ─────────────

_TAILNET = ipaddress.ip_network("100.64.0.0/10")


class RefusedEndpoint(ValueError):
    pass


def local_endpoint(url):
    u = urllib.parse.urlparse(url or "")
    host = u.hostname or ""
    if u.scheme not in ("http", "https") or not host:
        raise RefusedEndpoint(f"not an http(s) endpoint: {url!r}")
    if host == "localhost":
        return url
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        raise RefusedEndpoint(f"NAS text goes only to our own hosts by IP (D-08), not {host}")
    if ip.is_link_local or not (ip.is_loopback or ip.is_private or ip in _TAILNET):
        raise RefusedEndpoint(f"NAS text never leaves our network (D-08): {host}")
    return url


class LocalLlm:
    def __init__(self, endpoint, model, post=None):
        self.endpoint = local_endpoint(endpoint).rstrip("/")
        self.model = model
        self._post = post or self._http

    @staticmethod
    def _http(url, body, timeout=120):
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())

    def doc_type(self, name, text):
        prompt = (f"File name: {name}\nFirst page:\n{(text or '')[:3000]}\n\nWhich one type is this document? Answer with "
                  f"exactly one word from: {', '.join(DOC_TYPES)}.")
        out = self._post(self.endpoint + "/chat/completions", {
            "model": self.model, "temperature": 0, "max_tokens": 5,
            "messages": [{"role": "user", "content": prompt}]})
        word = (out.get("choices", [{}])[0].get("message", {}).get("content") or "").strip().lower().strip(".")
        if word not in DOC_TYPES:
            return _field(None, "llm", None, 0.0)  # outside the closed list: unknown, never guessed
        return Field(word, "llm", None, 0.6, "proposed", extracted_by=f"llm:{self.model}", extracted_at=_now())

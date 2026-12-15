"""Registry metadata from document content (plan P2 S2.03; RC-S4, MC-07, gaps
B2, B4, B5, B6).

Rules first (ST2.03.01), LLM second (ST2.03.02). Every proposal carries the
page and character span it was read from and a confidence; nothing here
approves anything: proposals go to RagFieldValue as 'proposed' and a person
reviews them (review queue, ST2.03.03).

  extract(pages)                      rule proposals from a document's first pages
  propose_llm(doc_id, pages, fields, call)
                                      LLM proposals for fields the rules left empty;
                                      kept only with a verbatim span and a value
                                      from the closed list (0.5 <= confidence <= 0.9)

    python -m forge_ingest.metadata --pages pages.jsonl --out proposals.jsonl [--llm]
        pages.jsonl: one {"docId", "pages": [text, ...]} per line (first pages)
        proposals.jsonl: one RagFieldValue row per line (scripts/registry-field-proposals-load.ts)
    --llm asks the local model (FORGE_INGEST_LLM_URL, OpenAI-compatible, night
    slot) for the fields the rules left empty, 2 at a time; documents already
    in the output are skipped, so a stopped run resumes.

One implementation (Python, for the pipeline's text); no dateparser or
lingua dependency: the date and month forms in Indian gazettes are listed here.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date

EXTRACTOR = "metadata-rules@1"

STATES = [
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana",
    "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra",
    "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
    "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Ladakh", "Lakshadweep",
    "Andaman and Nicobar Islands", "Dadra and Nagar Haveli and Daman and Diu",
    # Also city names: found through CITIES, never as a bare state name (a Punjab rule signed "Chandigarh").
    "Delhi", "Chandigarh", "Puducherry",
]
# Explicit state names and their other spellings (English, Hindi, dotted abbreviations).
_STATE_NAMES = {
    "Andhra Pradesh": ["Andhra Pradesh"], "Arunachal Pradesh": ["Arunachal Pradesh", "Arunchal Pradesh"], "Assam": ["Assam"],
    "Bihar": ["Bihar", "बिहार"], "Chhattisgarh": ["Chhattisgarh", "छत्तीसगढ़"], "Goa": ["Goa"], "Gujarat": ["Gujarat"],
    "Haryana": ["Haryana", "हरियाणा"], "Himachal Pradesh": ["Himachal Pradesh", "हिमाचल प्रदेश", "H.P."],
    "Jammu and Kashmir": ["Jammu and Kashmir", "Jammu & Kashmir", "J&K"], "Jharkhand": ["Jharkhand", "झारखण्ड", "झारखंड"],
    "Karnataka": ["Karnataka"], "Kerala": ["Kerala"], "Madhya Pradesh": ["Madhya Pradesh", "मध्य प्रदेश", "M.P."],
    "Maharashtra": ["Maharashtra"], "Manipur": ["Manipur"], "Meghalaya": ["Meghalaya"], "Mizoram": ["Mizoram"],
    "Nagaland": ["Nagaland"], "Odisha": ["Odisha", "Orissa"], "Punjab": ["Punjab"], "Rajasthan": ["Rajasthan", "राजस्थान"],
    "Sikkim": ["Sikkim"], "Tamil Nadu": ["Tamil Nadu"], "Telangana": ["Telangana"], "Tripura": ["Tripura"],
    "Uttar Pradesh": ["Uttar Pradesh", "उत्तर प्रदेश", "U.P."], "Uttarakhand": ["Uttarakhand", "Uttaranchal", "उत्तराखण्ड", "उत्तराखंड"],
    "West Bengal": ["West Bengal"], "Ladakh": ["Ladakh"], "Lakshadweep": ["Lakshadweep"],
    "Andaman and Nicobar Islands": ["Andaman and Nicobar"], "Dadra and Nagar Haveli and Daman and Diu": ["Dadra and Nagar Haveli"],
}
# City (canonical) -> (state, spellings). Explicit names only: an authority's
# acronym (MDDA) does not name a city.
CITIES = {
    "Dehradun": ("Uttarakhand", ["Dehradun", "Dehra Dun", "देहरादून"]), "Mussoorie": ("Uttarakhand", ["Mussoorie"]),
    "Haridwar": ("Uttarakhand", ["Haridwar", "हरिद्वार"]),
    "Lucknow": ("Uttar Pradesh", ["Lucknow", "लखनऊ"]), "Kanpur": ("Uttar Pradesh", ["Kanpur", "कानपुर"]),
    "Ghaziabad": ("Uttar Pradesh", ["Ghaziabad", "गाजियाबाद"]), "Greater Noida": ("Uttar Pradesh", ["Greater Noida"]),
    "Noida": ("Uttar Pradesh", ["Noida", "नोएडा"]), "Varanasi": ("Uttar Pradesh", ["Varanasi"]), "Agra": ("Uttar Pradesh", ["Agra"]),
    "Delhi": ("Delhi", ["New Delhi", "Delhi", "दिल्ली"]), "Chandigarh": ("Chandigarh", ["Chandigarh", "चंडीगढ़"]),
    "Puducherry": ("Puducherry", ["Puducherry", "Pondicherry"]),
    "Mumbai": ("Maharashtra", ["Mumbai", "Bombay"]), "Pune": ("Maharashtra", ["Pune"]), "Nagpur": ("Maharashtra", ["Nagpur"]),
    "Bengaluru": ("Karnataka", ["Bengaluru", "Bangalore"]), "Mysuru": ("Karnataka", ["Mysuru", "Mysore"]),
    "Chennai": ("Tamil Nadu", ["Chennai", "Madras"]), "Hyderabad": ("Telangana", ["Hyderabad"]),
    "Kolkata": ("West Bengal", ["Kolkata", "Calcutta"]), "Jaipur": ("Rajasthan", ["Jaipur", "जयपुर"]),
    "Ahmedabad": ("Gujarat", ["Ahmedabad"]), "Gandhinagar": ("Gujarat", ["Gandhinagar"]), "Surat": ("Gujarat", ["Surat"]),
    "Bhopal": ("Madhya Pradesh", ["Bhopal", "भोपाल"]), "Indore": ("Madhya Pradesh", ["Indore"]),
    "Gurugram": ("Haryana", ["Gurugram", "Gurgaon"]), "Faridabad": ("Haryana", ["Faridabad"]), "Shimla": ("Himachal Pradesh", ["Shimla", "शिमला"]),
    "Patna": ("Bihar", ["Patna", "पटना"]), "Ranchi": ("Jharkhand", ["Ranchi", "रांची"]), "Raipur": ("Chhattisgarh", ["Raipur", "रायपुर"]),
    "Bhubaneswar": ("Odisha", ["Bhubaneswar"]), "Thiruvananthapuram": ("Kerala", ["Thiruvananthapuram", "Trivandrum"]),
    "Kochi": ("Kerala", ["Kochi", "Cochin"]), "Guwahati": ("Assam", ["Guwahati"]), "Srinagar": ("Jammu and Kashmir", ["Srinagar"]),
    "Jammu": ("Jammu and Kashmir", ["Jammu"]), "Amaravati": ("Andhra Pradesh", ["Amaravati"]), "Panaji": ("Goa", ["Panaji"]),
}
KINDS = ["principal", "consolidation", "amendment", "government_order", "notification", "circular", "draft", "model", "guidance", "other"]
_KIND_RULES = [  # first match wins
    ("draft", re.compile(r"\bDRAFT\b|प्रारूप", re.I)),
    ("model", re.compile(r"\bModel\b|मॉडल", re.I)),
    ("amendment", re.compile(r"\bAmendments?\b|संशोधन", re.I)),
    ("government_order", re.compile(r"\bGovernment\s+Order\b|\bG\.\s?O\.|शासनादेश", re.I)),
    ("circular", re.compile(r"\bCircular\b|परिपत्र", re.I)),
    ("consolidation", re.compile(r"\bCompiled\b|\bConsolidated\b", re.I)),
    ("principal", re.compile(r"\bBye[\s-]?laws?\b|\bRegulations?\b|\bRules\b|\bCode\b|\bMaster\s+Plan\b|उपविधि|नियमावली", re.I)),
    ("notification", re.compile(r"\bNotification\b|अधिसूचना", re.I)),
]
_GAZETTE = re.compile(r"\bGAZETTE\b|राजपत्र", re.I)
TITLE_LINES = 6

_MONTHS = {m: i + 1 for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"])}
_MONTHS.update({m[:3]: i for m, i in list(_MONTHS.items())})
_MONTHS["sept"] = 9
_HI_MONTHS = {"जनवरी": 1, "फरवरी": 2, "फ़रवरी": 2, "मार्च": 3, "अप्रैल": 4, "मई": 5, "जून": 6, "जुलाई": 7, "अगस्त": 8,
              "सितम्बर": 9, "सितंबर": 9, "अक्टूबर": 10, "अक्तूबर": 10, "नवम्बर": 11, "नवंबर": 11, "दिसम्बर": 12, "दिसंबर": 12}
_EN_MONTH = r"(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?"
_HI_MONTH = "(?:" + "|".join(sorted(_HI_MONTHS, key=len, reverse=True)) + ")"
_DATE_FORMS = [
    ("dmy", re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(" + _EN_MONTH + r")[,.]?\s+(\d{4})\b", re.I)),
    ("mdy", re.compile(r"\b(" + _EN_MONTH + r")\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b", re.I)),
    ("hi", re.compile(r"(?<!\d)(\d{1,2})\s+(" + _HI_MONTH + r")[,]?\s+(\d{4})(?!\d)")),
    ("iso", re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")),
    ("num", re.compile(r"(?<![\d./-])(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?![\d./-])")),
]
_EFFECTIVE = re.compile(r"(?:with\s+effect\s+from|w\.?\s?e\.?\s?f\.?|come\s+into\s+force(?:\s+on|\s+from)?|प्रभावी|लागू)\W{0,6}(?:the\s+)?$", re.I)
_YEAR = re.compile(r"(?:\bBye[\s-]?laws?|\bRegulations?|\bRules|\bCode|\bAct|उपविधि|नियमावली)(?:[ \t]+for[ \t]+(?:[A-Z][\w]*[ \t]*){1,3})?[ \t]*[,:\-–]?[ \t]*((?:19|20)\d{2})(?!\d)", re.I)
_NOTIF = [
    (re.compile(r"\b(?:S\.\s?O\.|G\.\s?S\.\s?R\.)\s*\d{1,5}(?:\s?\([A-Za-z]\))?"), 0, 0.92),
    (re.compile(r"\bG\.\s?O\.\s*(?:\([A-Za-z]{1,3}\)\s*)?(?:Ms\.?\s*)?No\.?\s*[\w/\-().]+"), 0, 0.92),
    (re.compile(r"संख्या\s*[:\-]?\s*([^\s,।]+)"), 1, 0.85),
    (re.compile(r"\bNo\.\s*[:\-]?\s*([A-Z0-9][\w\-/().]*(?:[ \t]+[A-Z0-9][\w\-/().]*){0,4})"), 1, 0.8),
]
_LANG = [(re.compile(r"English\s+version\s+shall\s+prevail", re.I), "en"),
         (re.compile(r"Hindi\s+version\s+shall\s+prevail|हि(?:न्|ं)दी\s+पाठ\s+मान्य\s+होगा", re.I), "hi")]


def _ascii_digits(text: str) -> str:
    """Devanagari digits to ASCII, one character for one (offsets unchanged)."""
    return "".join(str(unicodedata.digit(ch)) if ch.isdigit() and not ch.isascii() else ch for ch in text)


def _span(page_no: int, page: str, start: int, end: int) -> dict:
    return {"page": page_no, "start": start, "end": end, "quote": page[start:end]}


def _proposal(field: str, value, span: dict, confidence: float) -> dict:
    return {"field": field, "value": value, "source": "rule", "sourceSpan": span, "confidence": round(confidence, 2),
            "extractedBy": EXTRACTOR, "reviewStatus": "proposed"}


def _name_pattern(name: str) -> re.Pattern:
    if re.search(r"[A-Za-z]", name):
        return re.compile(r"(?<![\w.])" + re.escape(name).replace(r"\ ", r"\s+") + r"(?![\w])", re.I if "." not in name and "&" not in name else 0)
    return re.compile(re.escape(name).replace(r"\ ", r"\s+"))


_STATE_PATTERNS = [(s, _name_pattern(n)) for s, names in _STATE_NAMES.items() for n in sorted(names, key=len, reverse=True)]
_CITY_PATTERNS = [(c, st, _name_pattern(n)) for c, (st, names) in CITIES.items() for n in sorted(names, key=len, reverse=True)]


def _find_all(pages: list, patterns: list) -> list:
    """(key, extra, page_no, start, end) of every match; a match inside a longer one is dropped."""
    hits = []
    for page_no, page in enumerate(pages, 1):
        for key, *rest in patterns:
            rx = rest[-1]
            for m in rx.finditer(page):
                hits.append((key, rest[0] if len(rest) > 1 else None, page_no, m.start(), m.end()))
    hits.sort(key=lambda h: (h[2], h[3], -(h[4] - h[3])))
    kept = []
    for h in hits:
        if any(k[2] == h[2] and k[3] <= h[3] and h[4] <= k[4] for k in kept):
            continue
        kept.append(h)
    return kept


def _places(pages: list) -> list:
    out = []
    states = _find_all(pages, _STATE_PATTERNS)
    # A city name inside a state name ("Jammu" in "Jammu and Kashmir") is not a city.
    cities = [c for c in _find_all(pages, _CITY_PATTERNS)
              if not any(st[2] == c[2] and st[3] <= c[3] and c[4] <= st[4] for st in states)]
    if cities:
        c, st, page_no, s, e = cities[0]
        out.append(_proposal("jurisdictionCity", c, _span(page_no, pages[page_no - 1], s, e), 0.9 if len({x[0] for x in cities}) == 1 else 0.7))
    if states:
        counts = {}
        for h in states:
            counts[h[0]] = counts.get(h[0], 0) + 1
        best = max(counts, key=lambda k: (counts[k], -min(i for i, h in enumerate(states) if h[0] == k)))
        h = next(x for x in states if x[0] == best)
        conf = 0.92 if len(counts) == 1 else 0.6
        out.append(_proposal("jurisdictionState", best, _span(h[2], pages[h[2] - 1], h[3], h[4]), conf))
    elif cities:
        implied = {x[1] for x in cities}
        c, st, page_no, s, e = cities[0]
        out.append(_proposal("jurisdictionState", st, _span(page_no, pages[page_no - 1], s, e), 0.85 if len(implied) == 1 else 0.6))
    return out


def _kind(pages: list) -> dict | None:
    lines = []
    for page_no, page in enumerate(pages, 1):
        pos = 0
        for line in page.split("\n"):
            if line.strip():
                lines.append((page_no, pos, line))
            pos += len(line) + 1
            if len(lines) >= TITLE_LINES:
                break
        if len(lines) >= TITLE_LINES:
            break
    gazette = bool(lines) and bool(_GAZETTE.search(lines[0][2]))
    for kind, rx in _KIND_RULES:
        if gazette and kind in ("principal", "consolidation", "circular"):
            # A gazette issue (header line) is a notification, whatever code it names.
            page_no, pos, line = lines[0]
            m = _GAZETTE.search(line)
            return _proposal("instrumentKind", "notification", _span(page_no, pages[page_no - 1], pos + m.start(), pos + m.end()), 0.85)
        for page_no, pos, line in lines:
            m = rx.search(line)
            if m:
                return _proposal("instrumentKind", kind, _span(page_no, pages[page_no - 1], pos + m.start(), pos + m.end()), 0.9)
    return None


def _to_date(form: str, g: tuple) -> date | None:
    try:
        if form == "dmy":
            return date(int(g[2]), _MONTHS[g[1].lower().rstrip(".")], int(g[0]))
        if form == "mdy":
            return date(int(g[2]), _MONTHS[g[0].lower().rstrip(".")], int(g[1]))
        if form == "hi":
            return date(int(g[2]), _HI_MONTHS[g[1]], int(g[0]))
        if form == "iso":
            return date(int(g[0]), int(g[1]), int(g[2]))
        return date(int(g[2]), int(g[1]), int(g[0]))  # Indian dd-mm-yyyy
    except (ValueError, KeyError):
        return None


def _dates(pages: list) -> list:
    found = []
    for page_no, page in enumerate(pages, 1):
        text = _ascii_digits(page)
        taken = []
        for form, rx in _DATE_FORMS:
            for m in rx.finditer(text):
                if any(a < m.end() and m.start() < b for a, b in taken):
                    continue
                d = _to_date(form, m.groups())
                if d and 1900 <= d.year <= 2099:
                    taken.append((m.start(), m.end()))
                    found.append((page_no, m.start(), m.end(), d))
    found.sort(key=lambda f: (f[0], f[1]))
    out, have = [], set()
    for page_no, s, e, d in found:
        before = _ascii_digits(pages[page_no - 1])[max(0, s - 40):s]
        field = "effectiveFrom" if _EFFECTIVE.search(before) else "gazetteDate"
        if field in have:
            continue
        have.add(field)
        out.append(_proposal(field, d.isoformat(), _span(page_no, pages[page_no - 1], s, e), 0.9))
    return out


def _first(pages: list, field: str, patterns: list) -> dict | None:
    best = None
    for page_no, page in enumerate(pages, 1):
        for rx, group, conf in patterns:
            m = rx.search(page)
            if m and (best is None or (page_no, m.start(group)) < (best[0], best[1].start(best[2]))):
                best = (page_no, m, group, conf)
        if best:
            break
    if not best:
        return None
    page_no, m, group, conf = best
    s, e = m.start(group), m.end(group)
    value = pages[page_no - 1][s:e].strip().rstrip(".,;")
    return _proposal(field, value, _span(page_no, pages[page_no - 1], s, s + len(value)), conf)


def _year(pages: list) -> dict | None:
    for page_no, page in enumerate(pages, 1):
        m = _YEAR.search(_ascii_digits(page))
        if m:
            return _proposal("year", int(m.group(1)), _span(page_no, page, m.start(1), m.end(1)), 0.85)
    return None


def _language(pages: list) -> dict | None:
    for page_no, page in enumerate(pages, 1):
        for rx, lang in _LANG:
            m = rx.search(page)
            if m:
                return _proposal("authoritativeLanguage", lang, _span(page_no, page, m.start(), m.end()), 0.95)
    return None


def extract(pages: list) -> list:
    """Rule proposals for one document from its first pages (text per page)."""
    pages = [p or "" for p in pages]  # spans index the text as given
    kind = _kind(pages)
    out = [] if kind and kind["value"] == "model" else _places(pages)
    out += [p for p in (_first(pages, "notificationNo", _NOTIF), _year(pages), kind, _language(pages)) if p]
    out += _dates(pages)
    return out


# ── LLM proposals (ST2.03.02) ────────────────────────────────────────────────

CLOSED = {
    "jurisdictionState": set(STATES),
    "instrumentKind": set(KINDS),
    "authoritativeLanguage": {"en", "hi"},
    "status": {"draft", "notified", "amended", "superseded", "withdrawn", "unknown"},
}
LLM_FIELDS = ["jurisdictionState", "jurisdictionCity", "authority", "instrumentKind", "status", "notificationNo", "authoritativeLanguage"]


def _locate(page: str, quote: str):
    tokens = quote.split()
    if not tokens:
        return None
    return re.search(r"\s+".join(re.escape(t) for t in tokens), page)


def propose_llm(doc_id: str, pages: list, fields: list, call) -> list:
    """Ask the model only for `fields`; keep a reply only with a verbatim span
    on an existing page and (for closed fields) a listed value. A model
    failure yields nothing; the document is asked again on the next run."""
    try:
        replies = call(doc_id, pages, list(fields)) or []
    except Exception as e:  # host down, timeout, bad JSON: resume next night
        print(f"[metadata] llm failed for {doc_id}: {type(e).__name__}", file=sys.stderr)
        return []
    out, seen = [], set()
    for r in replies:
        field, value, quote, page_no = r.get("field"), r.get("value"), r.get("quote") or "", r.get("page")
        if field not in fields or field in seen or value in (None, ""):
            continue
        if field in CLOSED and value not in CLOSED[field]:
            continue
        if not isinstance(page_no, int) or not 1 <= page_no <= len(pages):
            continue
        m = _locate(pages[page_no - 1], quote)
        if not m:
            continue
        conf = min(0.9, max(0.5, float(r.get("confidence", 0.7) or 0.7)))
        seen.add(field)
        out.append({"field": field, "value": value, "source": "llm", "sourceSpan": _span(page_no, pages[page_no - 1], m.start(), m.end()),
                    "confidence": conf, "extractedBy": f"metadata-llm@1:{os.environ.get('FORGE_INGEST_LLM_MODEL', 'local')}",
                    "reviewStatus": "proposed"})
    return out


def openai_call(url: str, model: str, timeout: int = 300):
    """A `call` for propose_llm against an OpenAI-compatible endpoint (local 27B)."""
    def call(doc_id: str, pages: list, fields: list) -> list:
        text = "\n\n".join(f"[page {i}]\n{p[:4000]}" for i, p in enumerate(pages[:3], 1))
        enums = {f: sorted(CLOSED[f]) for f in fields if f in CLOSED}
        prompt = ("From the document pages below, extract these fields: " + ", ".join(fields) +
                  ". Allowed values: " + json.dumps(enums, ensure_ascii=False) +
                  ". Answer ONLY a JSON list of objects {field, value, quote, page, confidence}; quote must be copied "
                  "exactly from the page. Leave out any field the pages do not state.\n\n" + text)
        body = json.dumps({"model": model, "temperature": 0, "messages": [{"role": "user", "content": prompt}]}).encode()
        req = urllib.request.Request(url.rstrip("/") + "/chat/completions", data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            content = json.loads(resp.read())["choices"][0]["message"]["content"]
        m = re.search(r"\[.*\]", content, re.S)
        return json.loads(m.group(0)) if m else []
    return call


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="registry metadata proposals (rules, optional local LLM)")
    ap.add_argument("--pages", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--llm", action="store_true")
    a = ap.parse_args(argv)
    with open(a.pages, encoding="utf-8") as f:
        docs = [json.loads(l) for l in f if l.strip()]
    done = set()
    if os.path.exists(a.out):
        with open(a.out, encoding="utf-8") as f:
            done = {json.loads(l)["documentId"] for l in f if l.strip()}
    call = openai_call(os.environ["FORGE_INGEST_LLM_URL"], os.environ.get("FORGE_INGEST_LLM_MODEL", "local")) if a.llm else None

    def one(d):
        rules = extract(d["pages"])
        props = rules
        if call:
            missing = [f for f in LLM_FIELDS if f not in {p["field"] for p in rules}]
            props = rules + (propose_llm(d["docId"], d["pages"], missing, call) if missing else [])
        return [{"documentId": d["docId"], **p} for p in props]

    todo = [d for d in docs if d["docId"] not in done]
    with ThreadPoolExecutor(max_workers=2 if call else 1) as pool, open(a.out, "a", encoding="utf-8") as f:
        for rows in pool.map(one, todo):
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(json.dumps({"documents": len(docs), "skipped": len(docs) - len(todo)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

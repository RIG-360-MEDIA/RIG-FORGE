"""
Plan P6 S6.05 (ST6.05.01, ST6.05.03): the firm's project master and fuzzy
project matching with human confirmation.

The master (OWN-17) is a CSV: code, name, client, site, plot_numbers,
survey_numbers, years, aliases (lists separated by ';'; aliases include
Hindi and romanised spellings). Matching compares folder names, title
blocks and first-page text with each project's code (exact), name and
aliases (fuzzy, best window of the alias's length in the text, so a surname
alone never matches a two-word project name). A match is only ever a
PROPOSAL: it becomes a boost field after the owner or architect checks a
50-row sample per folder with <= 4% error (bulk_approval_allowed) and
approves it. Uses rapidfuzz when installed (proven OSS, MIT); the same ratio
from difflib otherwise. Standard library only.
"""
import csv
import difflib
import io
import json
import re
import sqlite3
import unicodedata
from dataclasses import dataclass

THRESHOLD = 85.0
SAMPLE_MIN = 50
SAMPLE_MAX_ERROR = 0.04

try:  # pragma: no cover - depends on the environment
    from rapidfuzz import fuzz as _fuzz

    def _ratio(a, b):
        return float(_fuzz.ratio(a, b))
except ImportError:  # pragma: no cover
    def _ratio(a, b):
        return difflib.SequenceMatcher(None, a, b).ratio() * 100.0


@dataclass(frozen=True)
class Project:
    code: str
    name: str
    client: str = ""
    site: str = ""
    plot_numbers: tuple = ()
    survey_numbers: tuple = ()
    years: tuple = ()
    aliases: tuple = ()


@dataclass(frozen=True)
class Match:
    code: str
    score: float
    matched: str
    status: str = "proposed"


def _list(v):
    return tuple(x.strip() for x in (v or "").split(";") if x.strip())


def load_master(text):
    rows = list(csv.DictReader(io.StringIO(text)))
    if rows and not {"code", "name"} <= set(rows[0].keys()):
        raise ValueError("project master needs at least the columns code and name")
    if not rows and "code" not in (text.split("\n", 1)[0]):
        raise ValueError("project master needs at least the columns code and name")
    out = []
    for i, r in enumerate(rows, 2):
        code, name = (r.get("code") or "").strip(), (r.get("name") or "").strip()
        if not code or not name:
            raise ValueError(f"line {i}: every project needs a code and a name")
        out.append(Project(code, name, (r.get("client") or "").strip(), (r.get("site") or "").strip(),
                           _list(r.get("plot_numbers")), _list(r.get("survey_numbers")), _list(r.get("years")),
                           _list(r.get("aliases"))))
    return out


class ProjectStore:
    def __init__(self, path):
        self.db = sqlite3.connect(path, timeout=120)
        self.db.execute("""CREATE TABLE IF NOT EXISTS nas_projects (code TEXT PRIMARY KEY, name TEXT, client TEXT,
            site TEXT, plot_numbers TEXT, survey_numbers TEXT, years TEXT, aliases TEXT)""")
        self.db.commit()

    def load(self, projects):
        with self.db:
            self.db.executemany("INSERT OR REPLACE INTO nas_projects VALUES (?,?,?,?,?,?,?,?)", [
                (p.code, p.name, p.client, p.site, json.dumps(p.plot_numbers), json.dumps(p.survey_numbers),
                 json.dumps(p.years), json.dumps(p.aliases, ensure_ascii=False)) for p in projects])
        with_aliases = sum(1 for p in projects if p.aliases)
        share = round(with_aliases / len(projects), 3) if projects else 0.0
        loaded = self.db.execute("SELECT COUNT(*) FROM nas_projects WHERE code IN (%s)" % ",".join("?" * len(projects)),
                                 [p.code for p in projects]).fetchone()[0] if projects else 0
        return {"rows": len(projects), "loaded": loaded, "with_aliases": with_aliases, "alias_share": share,
                "complete": share >= 0.9}

    def all(self):
        return [Project(c, n, cl, s, tuple(json.loads(pn)), tuple(json.loads(sn)), tuple(json.loads(y)), tuple(json.loads(a)))
                for c, n, cl, s, pn, sn, y, a in self.db.execute("SELECT * FROM nas_projects ORDER BY code")]


def normalise(text):
    t = unicodedata.normalize("NFC", text or "").lower()
    t = re.sub(r"[_/\\.,:;()|\[\]{}\"'`+&]+|(?<!\w)-|-(?!\w)", " ", t)
    return " ".join(t.split())


def _tokens(text):
    return normalise(text).replace("-", " ").split()


def _best_window(alias, tokens, token_set):
    at = alias.replace("-", " ").split()
    if not at:
        return 0.0
    # cheap pre-filter: some alias word must be (nearly) in the text
    if not any(w in token_set or any(_ratio(w, t) >= 80 for t in token_set if abs(len(t) - len(w)) <= 2) for w in at if len(w) >= 3):
        return 0.0
    a = " ".join(at)
    best = 0.0
    n = len(at)
    for size in {max(1, n - 1), n, n + 1}:
        for i in range(0, max(0, len(tokens) - size) + 1):
            best = max(best, _ratio(a, " ".join(tokens[i:i + size])))
    return best


def match(text, projects, threshold=THRESHOLD):
    """Proposed project matches for one text (best first)."""
    norm = normalise(text)
    tokens = _tokens(text)
    token_set = set(tokens)
    out = []
    for p in projects:
        if re.search(rf"(?<![a-z0-9]){re.escape(p.code.lower())}(?![a-z0-9])", norm):
            out.append(Match(p.code, 100.0, p.code))
            continue
        best = max(((_best_window(normalise(n), tokens, token_set), n) for n in (p.name, *p.aliases)), default=(0.0, ""))
        if best[0] >= threshold:
            out.append(Match(p.code, round(best[0], 1), best[1]))
    return sorted(out, key=lambda m: -m.score)


def bulk_approval_allowed(checked, wrong):
    """ST6.05.03: a folder's proposals may be bulk-approved only after a
    checked sample of at least 50 rows with at most 4% wrong."""
    return checked >= SAMPLE_MIN and wrong / checked <= SAMPLE_MAX_ERROR

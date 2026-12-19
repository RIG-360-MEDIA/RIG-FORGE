"""The page_quality writer (plan AR3-01, AR3-06; ST3.01.01, ST3.03.03).

Every page of every document gets one row: its triage v2 route and why, the
features the route was decided on, and (after a re-read) the page quality
score and verdict. A page whose verdict is REVIEW is still indexed with
quality=review but is excluded from the rules store (S5.07).

Rows are written to a SQLite store in the build's work folder (same columns
as the Postgres table public.page_quality, prisma/manual
2026-12-15-page-quality.sql). `to_sql` renders them as an idempotent
INSERT ... ON CONFLICT script for the ingest identity to load into Postgres
once the owner allows the table (OWN-08); this module never connects to
Postgres itself.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import time
from dataclasses import asdict, dataclass, field

from . import triage
from .config import TriageThresholds

COLUMNS = (
    "id", "organization_id", "corpus", "server", "path", "doc_id", "sha256", "page", "page_count", "route", "reason",
    "text_layer_score", "script_ratio", "legacy_font", "page_width", "page_height", "image_share", "digit_count",
    "quality", "quality_status", "review_reasons", "ocr_engine", "ocr_confidence", "disagreement_share",
    "digit_conflicts", "triage_version", "updated_at",
)


@dataclass(frozen=True)
class PageQualityRow:
    corpus: str
    server: str
    path: str
    doc_id: str | None
    sha256: str | None
    page: int  # 1-based
    page_count: int
    route: str
    reason: str
    text_layer_score: float | None
    script_ratio: float
    legacy_font: bool
    page_width: float
    page_height: float
    image_share: float
    digit_count: int
    quality: float | None = None
    quality_status: str = "pending"  # pending (not re-read yet) | ok | review
    review_reasons: tuple = field(default_factory=tuple)
    ocr_engine: str | None = None
    ocr_confidence: float | None = None
    disagreement_share: float | None = None
    digit_conflicts: int = 0
    triage_version: str = triage.TRIAGE_V2_VERSION


def row_id(org: str, corpus: str, server: str, path: str, page: int) -> str:
    return hashlib.sha256(f"{org}:{corpus}:{server}:{path}:{page}".encode()).hexdigest()[:32]


# ── page quality score ──────────────────────────────────────────────────────

def garble_ratio(text: str) -> float:
    """Share of the page that is not language: 1 - dictionary hits (Devanagari
    vowel-sign starts count as misses), 0 when too few words to judge."""
    st = triage.text_stats(text)
    if st["words"] < triage.MIN_WORDS_FOR_DICT:
        return 0.0
    hit = st["dict_hit"] * (1 - st["dep_start_rate"]) if st["deva_share"] >= 0.2 else st["dict_hit"]
    return round(max(0.0, min(1.0, 1 - hit + st["noise_share"])), 4)


def quality_score(*, text_layer_score: float | None, ocr_confidence: float | None, disagreement_share: float | None,
                  garble_ratio: float) -> float:
    """Page quality in [0, 1] = f(text-layer score, OCR confidence,
    disagreement share, garble ratio). Our own weighting (plan ST3.03.03
    names the inputs, not the formula): the reading's own confidence, minus
    half the share of lines two reads disagree on, minus half the garble."""
    base = []
    if text_layer_score is not None:
        base.append(text_layer_score)
    if ocr_confidence is not None:
        base.append(ocr_confidence / 100.0)
    q = max(base) if base else 0.5
    q -= 0.5 * (disagreement_share or 0.0)
    q -= 0.5 * garble_ratio
    return round(max(0.0, min(1.0, q)), 4)


def verdict(quality: float, *, digit_conflicts: int, table_conflicts: int, catastrophic: bool,
            thresholds: TriageThresholds | None = None) -> tuple:
    """("ok" | "review", reasons). Any table-cell digit disagreement, any
    digit conflict, a catastrophic reading or a low score -> review."""
    th = thresholds or TriageThresholds()
    reasons = []
    if catastrophic:
        reasons.append("catastrophic reading")
    if table_conflicts:
        reasons.append(f"{table_conflicts} table cell(s) with digits the two reads disagree on")
    if digit_conflicts:
        reasons.append(f"{digit_conflicts} digit conflict(s) between reads")
    if quality < th.quality_review_below and not catastrophic:
        reasons.append(f"page quality {quality:.2f} below {th.quality_review_below:.2f}")
    return ("review" if reasons else "ok"), tuple(reasons)


# ── rows from a PDF ─────────────────────────────────────────────────────────

def rows_for_pages(pages: list, *, corpus: str, server: str, path: str, doc_id, sha256, thresholds=None) -> list:
    """One row per page (no page cap)."""
    from . import convert

    named = {s.font for p in pages for s in p.spans if s.font and triage.LEGACY_FONT.search(s.font)}
    kfonts = convert.legacy_fonts_for(pages, named, convert.kruti_fonts(pages))
    out = []
    for p in pages:
        m, f = triage.page_features(p, kfonts)
        route, why = triage.decide_v2(m, f, thresholds)
        out.append(PageQualityRow(
            corpus=corpus, server=server, path=path, doc_id=doc_id, sha256=sha256, page=p.index + 1,
            page_count=len(pages), route=route, reason=why, text_layer_score=f.text_layer_score,
            script_ratio=f.script_ratio, legacy_font=f.legacy_font, page_width=f.width, page_height=f.height,
            image_share=f.image_share, digit_count=f.digit_count,
            quality_status="review" if route == triage.REVIEW else "pending",
            review_reasons=(why,) if route == triage.REVIEW else (),
        ))
    return out


def rows_for_pdf(file_path: str, **kw) -> list:
    from . import pdf

    doc = pdf.open_pdf(file_path)
    try:
        pages = [pdf.read_page(doc, i) for i in range(len(doc))]
    finally:
        doc.close()
    return rows_for_pages(pages, **kw)


# ── SQLite store (build work folder) ────────────────────────────────────────

_SQLITE_TYPES = {
    "page": "INTEGER", "page_count": "INTEGER", "digit_count": "INTEGER", "digit_conflicts": "INTEGER",
    "legacy_font": "INTEGER", "text_layer_score": "REAL", "script_ratio": "REAL", "page_width": "REAL",
    "page_height": "REAL", "image_share": "REAL", "quality": "REAL", "ocr_confidence": "REAL",
    "disagreement_share": "REAL", "updated_at": "REAL",
}


class PageQualityStore:
    def __init__(self, path: str, org: str = "trijya"):
        self.org = org
        self.db = sqlite3.connect(path, timeout=120)
        self.ensure(self.db)

    @staticmethod
    def ensure(db: sqlite3.Connection):
        cols = ", ".join(f"{c} {_SQLITE_TYPES.get(c, 'TEXT')}" + (" PRIMARY KEY" if c == "id" else "") for c in COLUMNS)
        db.execute(f"CREATE TABLE IF NOT EXISTS page_quality ({cols})")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS page_quality_page ON page_quality(organization_id, corpus, server, path, page)")
        db.commit()

    def _values(self, r: PageQualityRow) -> tuple:
        d = asdict(r)
        d["id"] = row_id(self.org, r.corpus, r.server, r.path, r.page)
        d["organization_id"] = self.org
        d["legacy_font"] = int(r.legacy_font)
        d["review_reasons"] = json.dumps(list(r.review_reasons), ensure_ascii=False)
        d["updated_at"] = time.time()
        return tuple(d[c] for c in COLUMNS)

    def upsert(self, rows: list):
        marks = ",".join("?" * len(COLUMNS))
        self.db.executemany(f"INSERT OR REPLACE INTO page_quality ({','.join(COLUMNS)}) VALUES ({marks})",
                            [self._values(r) for r in rows])
        self.db.commit()

    def count(self) -> int:
        return int(self.db.execute("SELECT COUNT(*) FROM page_quality").fetchone()[0])

    def missing_pages(self, corpus: str, server: str, path: str, page_count: int) -> list:
        have = {r[0] for r in self.db.execute(
            "SELECT page FROM page_quality WHERE organization_id=? AND corpus=? AND server=? AND path=?",
            (self.org, corpus, server, path))}
        return [p for p in range(1, page_count + 1) if p not in have]

    def route_distribution(self, corpus: str) -> dict:
        return dict(self.db.execute("SELECT route, COUNT(*) FROM page_quality WHERE corpus=? GROUP BY route", (corpus,)).fetchall())

    def pages_to_reread(self, corpus: str, routes=(triage.OCR, triage.CONVERT)) -> list:
        """(server, path, page, route) of pages the re-read job reads, in document order."""
        marks = ",".join("?" * len(routes))
        return self.db.execute(
            f"SELECT server, path, page, route FROM page_quality WHERE corpus=? AND route IN ({marks}) "
            "ORDER BY server, path, page", (corpus, *routes)).fetchall()

    def set_quality(self, corpus: str, server: str, path: str, page: int, *, quality: float, status: str,
                    reasons: tuple, engine: str | None, confidence: float | None, disagreement: float | None,
                    digit_conflicts: int):
        self.db.execute(
            "UPDATE page_quality SET quality=?, quality_status=?, review_reasons=?, ocr_engine=?, ocr_confidence=?, "
            "disagreement_share=?, digit_conflicts=?, updated_at=? WHERE organization_id=? AND corpus=? AND server=? "
            "AND path=? AND page=?",
            (quality, status, json.dumps(list(reasons), ensure_ascii=False), engine, confidence, disagreement,
             digit_conflicts, time.time(), self.org, corpus, server, path, page))
        self.db.commit()

    def rows(self) -> list:
        """Every stored row as PageQualityRow (for the Postgres load script)."""
        cur = self.db.execute(f"SELECT {','.join(COLUMNS)} FROM page_quality ORDER BY corpus, server, path, page")
        out = []
        for r in cur:
            d = dict(zip(COLUMNS, r))
            for k in ("id", "organization_id", "updated_at"):
                d.pop(k)
            d["legacy_font"] = bool(d["legacy_font"])
            d["review_reasons"] = tuple(json.loads(d["review_reasons"] or "[]"))
            out.append(PageQualityRow(**d))
        return out


# ── Postgres load script ────────────────────────────────────────────────────

def _lit(v) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(float(v)) if isinstance(v, float) else str(v)
    return "'" + str(v).replace("'", "''") + "'"


def to_sql(rows: list, org: str = "trijya") -> str:
    """Idempotent load script for public.page_quality (one statement per row)."""
    out = ["BEGIN;"]
    upd = ", ".join(f"{c} = EXCLUDED.{c}" for c in COLUMNS if c not in ("id", "organization_id", "corpus", "server", "path", "page"))
    for r in rows:
        d = asdict(r)
        d["id"] = row_id(org, r.corpus, r.server, r.path, r.page)
        d["organization_id"] = org
        d["review_reasons"] = "{" + ",".join('"' + x.replace("\\", "\\\\").replace('"', '\\"') + '"' for x in r.review_reasons) + "}"
        vals = []
        for c in COLUMNS:
            if c == "updated_at":
                vals.append("CURRENT_TIMESTAMP")
            elif c == "review_reasons":
                vals.append(_lit(d[c]) + "::text[]")
            else:
                vals.append(_lit(d[c]))
        out.append(f"INSERT INTO public.page_quality ({', '.join(COLUMNS)}) VALUES ({', '.join(vals)}) "
                   f"ON CONFLICT (organization_id, corpus, server, path, page) DO UPDATE SET {upd};")
    out.append("COMMIT;")
    return "\n".join(out) + "\n"

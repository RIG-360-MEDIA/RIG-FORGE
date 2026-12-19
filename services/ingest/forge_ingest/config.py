"""Settings, all from the environment (defaults fit TRIJYA-3)."""
import os
from dataclasses import dataclass, field


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


_ON, _OFF = ("1", "true"), ("", "0", "false")


def flag(name: str) -> bool:
    """A feature flag, with the one grammar every RIG Forge flag uses
    (config/flags.json "flagGrammar"): on = "1" or "true", off = unset, "",
    "0" or "false" (trimmed, any case). Anything else is refused, so a typo
    never runs as "off" while it is measured as "on"."""
    v = os.environ.get(name, "").strip().lower()
    if v in _ON:
        return True
    if v in _OFF:
        return False
    raise ValueError(f"{name}={os.environ.get(name)!r}: use 1/true (on) or 0/false/unset (off)")


@dataclass(frozen=True)
class Settings:
    org: str = field(default_factory=lambda: _env("FORGE_INGEST_ORG", "trijya"))
    connector_url: str = field(default_factory=lambda: _env("FORGE_INGEST_CONNECTOR", "http://127.0.0.1:8787").rstrip("/"))
    qdrant_url: str = field(default_factory=lambda: _env("FORGE_INGEST_QDRANT", "http://127.0.0.1:6333").rstrip("/"))
    qdrant_key_file: str = field(default_factory=lambda: os.path.expanduser(_env("FORGE_INGEST_QDRANT_KEY_FILE", "~/qdrant/api-key")))
    embed_model: str = field(default_factory=lambda: _env("FORGE_INGEST_EMBED_MODEL", "intfloat/multilingual-e5-large"))
    embed_dim: int = field(default_factory=lambda: int(_env("FORGE_INGEST_EMBED_DIM", "1024")))
    passage_prefix: str = field(default_factory=lambda: _env("FORGE_INGEST_PASSAGE_PREFIX", "passage: "))
    # Texts per /embed call by day and by night (IST). The connector embeds one
    # micro-batch at a time with live searches first, so small day batches keep
    # a search's wait short.
    embed_batch_day: int = field(default_factory=lambda: int(_env("FORGE_INGEST_EMBED_BATCH_DAY", "16")))
    embed_batch_night: int = field(default_factory=lambda: int(_env("FORGE_INGEST_EMBED_BATCH_NIGHT", "32")))
    # Pause embedding while the shared GPU is this busy (ROBIN, searches).
    gpu_busy_pct: int = field(default_factory=lambda: int(_env("FORGE_INGEST_GPU_BUSY_PCT", "60")))
    # Decision D-3 (docs/DECISIONS.md): bulk GPU embedding only at night (IST
    # 22:00-07:00); by day the GPU is ROBIN's and live search's. Parsing and
    # OCR (CPU) go on by day. Set 0 only for a run the owner allows by day.
    gpu_night_only: bool = field(default_factory=lambda: _env("FORGE_INGEST_GPU_NIGHT_ONLY", "1") != "0")
    work_dir: str = field(default_factory=lambda: os.path.expanduser(_env("FORGE_INGEST_WORK", "~/forge-ingest/work")))
    # deploy/tesseract1.sh runs ~/ocr/bin/tesseract on one thread (OCR pages run in a pool).
    tesseract_cmd: str = field(default_factory=lambda: os.path.expanduser(_env("FORGE_INGEST_TESSERACT", "~/forge-ingest/current/deploy/tesseract1.sh")))
    ocr_lang: str = field(default_factory=lambda: _env("FORGE_INGEST_OCR_LANG", "hin+eng"))
    ocr_dpi: int = field(default_factory=lambda: int(_env("FORGE_INGEST_OCR_DPI", "300")))
    docling_threads: int = field(default_factory=lambda: int(_env("FORGE_INGEST_DOCLING_THREADS", "6")))
    docling_window: int = field(default_factory=lambda: int(_env("FORGE_INGEST_DOCLING_WINDOW", "25")))
    max_file_mb: int = field(default_factory=lambda: int(_env("FORGE_INGEST_MAX_FILE_MB", "400")))
    # RT-B-03: skip a PDF whose page texts are already read (near_dup.py). Off by
    # default: it gives state copies of a shared text 0 points, which removes
    # them from state-scoped search until copies are indexed as copyOf (S2.05).
    near_dup_skip: bool = field(default_factory=lambda: flag("FORGE_NEAR_DUP_SKIP"))


def _f(name: str, default: str) -> float:
    return float(_env(name, default))


@dataclass(frozen=True)
class TriageThresholds:
    """Triage v2 and page-quality thresholds (plan ST3.01.01 c, ST3.03.03).

    The v1 route rules keep their own constants in triage.py (measured on the
    bylaws, 9 Dec); these are the rules v2 adds. All overridable from the
    environment so a re-tune is a config change, not a code change.
    """

    # A page larger than about A2 is a drawing sheet (plan 16 ST6.02.01: 1,300 pt).
    drawing_min_pt: float = field(default_factory=lambda: _f("FORGE_TRIAGE_DRAWING_MIN_PT", "1300"))
    # No text and less image than this: a blank page, sent to REVIEW (never an OCR loop).
    blank_image_share: float = field(default_factory=lambda: _f("FORGE_TRIAGE_BLANK_IMAGE_SHARE", "0.05"))
    # Page quality below this goes to REVIEW (still indexed with quality=review).
    quality_review_below: float = field(default_factory=lambda: _f("FORGE_QUALITY_REVIEW_BELOW", "0.6"))
    # Converter vs OCR: a line whose word distance is above this is a disagreement
    # (to be set on 20 OCR-GT Kruti pages, ST3.03.02 c; 0.35 until then).
    convert_disagree: float = field(default_factory=lambda: _f("FORGE_RECONCILE_LINE_DISAGREE", "0.35"))
    # Share of disagreeing lines above which a converted page goes to REVIEW.
    convert_review_share: float = field(default_factory=lambda: _f("FORGE_RECONCILE_REVIEW_SHARE", "0.5"))
    # Per-page OCR timeout (plan section 5, temporal row: default 120 s).
    ocr_timeout_s: float = field(default_factory=lambda: _f("FORGE_OCR_PAGE_TIMEOUT_S", "120"))

"""Settings, all from the environment (defaults fit TRIJYA-3)."""
import os
from dataclasses import dataclass, field


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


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

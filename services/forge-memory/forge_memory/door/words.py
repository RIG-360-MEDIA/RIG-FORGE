"""The words on a photo or plan a person attached, read on this computer (tesseract). They go back to the person to see; nothing is kept."""

from __future__ import annotations

import base64
import binascii
import io
import logging
import os
import shutil
import threading

import pytesseract
from forge_ingest import ocr

from .rooms import Busy

log = logging.getLogger("forge.door")

LARGEST = 8 * 1024 * 1024
MOST_PIXELS = 40_000_000
MOST_WORDS = 3000  # letters; the question box takes 4000
SECONDS = 45  # for reading one picture
WAIT = 20.0  # for a turn
TURNS = threading.BoundedSemaphore(2)  # reading is heavy work: at most two pictures at once


def words_of(picture: str) -> str | None:
    """None: not a picture that can be read. "": a picture without readable words. Busy: two are being read already."""
    if not TURNS.acquire(timeout=WAIT):
        raise Busy
    try:
        return _read(picture)
    finally:
        TURNS.release()


def _read(picture: str) -> str | None:
    from PIL import Image

    try:
        raw = base64.b64decode(picture, validate=True)
        if not 0 < len(raw) <= LARGEST:
            return None
        with Image.open(io.BytesIO(raw)) as opened:
            if opened.format not in ("JPEG", "PNG", "WEBP", "TIFF") or opened.width * opened.height > MOST_PIXELS:
                return None
            image = opened.convert("L")
        image.thumbnail((4000, 4000))
        pytesseract.pytesseract.tesseract_cmd = os.environ.get("FORGE_TESSERACT") or shutil.which("tesseract") or "tesseract"
        text = pytesseract.image_to_string(image, lang="eng+hin", config=ocr.OCR_CONFIG, timeout=SECONDS)
    except (binascii.Error, ValueError, OSError, RuntimeError, Image.DecompressionBombError) as problem:
        log.warning("an attached picture could not be read: %s", type(problem).__name__)
        return None
    return "\n".join(line.strip() for line in text.splitlines() if line.strip())[:MOST_WORDS]

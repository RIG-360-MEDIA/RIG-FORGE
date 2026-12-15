"""OCR (gap E3): Tesseract 5 (hin+eng), the engine the connector already runs
on this box (~/ocr, conda-forge), for scanned pages, broken text layers and
image files (JPG/PNG/TIFF).

Each page is read at OCR_DPI as is and after cleaning (median denoise,
contrast, Otsu black and white) and the more confident reading is kept, the
rule the connector measured on noisy Hindi setback tables (Oct 2026).
Repetition loops are capped (R05: VLM and OCR loops in production), and a
reading below CATASTROPHIC_CONF is flagged for review.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass

CATASTROPHIC_CONF = 40.0
GOOD_CONF = 85.0
MAX_LINE_REPEATS = 3
OCR_CONFIG = "--oem 1 --psm 3"


@dataclass(frozen=True)
class OcrResult:
    text: str
    confidence: float
    variant: str
    repeats_cut: int
    digits_fixed: int = 0

    @property
    def catastrophic(self) -> bool:
        return self.confidence < CATASTROPHIC_CONF or len(re.sub(r"\s", "", self.text)) < 5


def _clean(img):
    from PIL import ImageFilter, ImageOps

    img = ImageOps.autocontrast(img.filter(ImageFilter.MedianFilter(3)))
    hist = img.histogram()
    total = sum(hist)
    sum_all = sum(i * h for i, h in enumerate(hist))
    w_b = sum_b = 0
    best, threshold = -1.0, 128
    for t in range(256):
        w_b += hist[t]
        w_f = total - w_b
        if not w_b or not w_f:
            continue
        sum_b += t * hist[t]
        between = w_b * w_f * (sum_b / w_b - (sum_all - sum_b) / w_f) ** 2
        if between > best:
            best, threshold = between, t
    return img.point(lambda x: 255 if x > threshold else 0)


def _data(img, lang: str, cmd: str) -> dict:
    import pytesseract

    pytesseract.pytesseract.tesseract_cmd = cmd
    return pytesseract.image_to_data(img, lang=lang, config=OCR_CONFIG, nice=15, output_type=pytesseract.Output.DICT)


def _from_data(d: dict) -> tuple:
    """(mean confidence, text, words) from Tesseract's image_to_data; words
    are (text, (left, top, right, bottom) in pixels, confidence)."""
    lines, confs, words = {}, [], []
    for i, word in enumerate(d["text"]):
        if not word.strip():
            continue
        key = (d["block_num"][i], d["par_num"][i], d["line_num"][i])
        lines.setdefault(key, []).append(word)
        c = float(d["conf"][i])
        if c >= 0:
            confs.append(c)
        x, y, w, h = d["left"][i], d["top"][i], d["width"][i], d["height"][i]
        words.append((word, (float(x), float(y), float(x + w), float(y + h)), c))
    out, last = [], None
    for key in sorted(lines):
        if last is not None and key[:2] != last[:2]:
            out.append("")
        out.append(" ".join(lines[key]))
        last = key
    return (sum(confs) / len(confs) if confs else 0.0), "\n".join(out), words


def _read(img, lang: str, cmd: str):
    conf, text, _ = _from_data(_data(img, lang, cmd))
    return conf, text


def cap_repeats(text: str, max_repeats: int = MAX_LINE_REPEATS) -> tuple:
    """Cut runs of the same line (and the same token inside a line) beyond
    max_repeats. Returns (text, how many repeats were cut)."""
    cut = 0
    out, prev, run = [], None, 0
    for line in text.split("\n"):
        key = line.strip()
        if key and key == prev:
            run += 1
            if run > max_repeats:
                cut += 1
                continue
        else:
            prev, run = key, 0
        toks = line.split(" ")
        kept, tprev, trun = [], None, 0
        for t in toks:
            if t and t == tprev:
                trun += 1
                if trun > max_repeats * 2:
                    cut += 1
                    continue
            else:
                tprev, trun = t, 0
            kept.append(t)
        out.append(" ".join(kept))
    return "\n".join(out), cut


_LOOKALIKE = str.maketrans({"S": "5", "s": "5", "i": "1", "I": "1", "l": "1", "O": "0", "o": "0"})
_NUMTOKEN = re.compile(r"(?<![A-Za-z\u0900-\u097f])[0-9SsiIlOo][0-9SsiIlOo.,]*[0-9SsiIlOo](?![A-Za-z\u0900-\u097f])")


def fix_digit_lookalikes(text: str) -> tuple:
    """Tesseract reads digits as look-alike letters in numeric cells ("S00",
    "20i7", "50i-750"). A token made only of digits and those letters, with at
    least two real digits and exactly one look-alike, is read as a number.
    Our own heuristic (not from a paper); counted in the audit so its effect
    can be checked. Returns (text, tokens changed)."""
    n = 0

    def fix(m):
        nonlocal n
        tok = m.group(0)
        digits = sum(ch.isdigit() for ch in tok)
        looks = sum(ch in "SsiIlOo" for ch in tok)
        if digits >= 2 and looks == 1:
            n += 1
            return tok.translate(_LOOKALIKE)
        return tok

    return _NUMTOKEN.sub(fix, text), n


def ocr_image(img, lang: str, cmd: str) -> OcrResult:
    return ocr_image_words(img, lang, cmd)[0]


def ocr_image_words(img, lang: str, cmd: str) -> tuple:
    """(OcrResult, words of the kept variant). Same reading as ocr_image."""
    if not os.path.exists(cmd):
        raise RuntimeError(f"tesseract not found at {cmd}")
    best = (-1.0, "", "", [])
    for name, variant in (("plain", img), ("clean", None)):
        image = variant if variant is not None else _clean(img)
        conf, text, words = _from_data(_data(image, lang, cmd))
        if conf > best[0]:
            best = (conf, text, name, words)
        if name == "plain" and conf >= GOOD_CONF:
            break  # a clean scan: the cleaned variant rarely beats it, and costs as much again
    text, cut = cap_repeats(best[1])
    text, fixed = fix_digit_lookalikes(text)
    res = OcrResult(text=text, confidence=round(best[0], 1), variant=best[2], repeats_cut=cut, digits_fixed=fixed)
    return res, best[3]


def image_frames(path: str):
    """Every frame of an image file (multi-page TIFF included), grayscale."""
    from PIL import Image, ImageSequence

    with Image.open(path) as im:
        for frame in ImageSequence.Iterator(im):
            f = frame.convert("L")
            if f.width * f.height > 16_000_000:
                scale = (16_000_000 / (f.width * f.height)) ** 0.5
                f = f.resize((int(f.width * scale), int(f.height * scale)))
            yield f.copy()


# ── CER ──────────────────────────────────────────────────────────────────────

def _norm(s: str) -> str:
    import unicodedata

    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", s or "")).strip()


def cer(reference: str, hypothesis: str) -> float:
    """Character error rate: Levenshtein distance / reference length, on NFC
    text with whitespace collapsed."""
    r, h = _norm(reference), _norm(hypothesis)
    if not r:
        return 0.0 if not h else 1.0
    prev = list(range(len(h) + 1))
    for i, rc in enumerate(r, 1):
        cur = [i] + [0] * len(h)
        for j, hc in enumerate(h, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (rc != hc))
        prev = cur
    return prev[-1] / len(r)

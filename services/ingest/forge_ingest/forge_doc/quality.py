"""Per-page quality signals shared by the three builders."""
from __future__ import annotations

import re
import unicodedata
import zlib

_DEV = re.compile(r"[\u0900-\u097f]+")


def char_error_proxy(text: str) -> float:
    """Share of 'bad' characters: U+FFFD, private-use, stray controls, plus (for Devanagari) share of
    words that start with a vowel sign/virama (a typed-before-consonant or unconverted-legacy symptom)."""
    s = re.sub(r"\s+", "", text)
    if not s:
        return 0.0
    bad = sum(1 for c in s if c == "\ufffd" or "\ue000" <= c <= "\uf8ff" or (ord(c) < 32) or 0x80 <= ord(c) < 0xa0)
    ratio = bad / len(s)
    words = _DEV.findall(text)
    if len(words) >= 5:
        w = sum(1 for x in words if unicodedata.category(x[0]).startswith("M") or x[0] == "\u094d") / len(words)
        ratio = max(ratio, w)
    return round(min(ratio, 1.0), 4)


def is_runaway(text: str, min_len: int = 600, max_ratio: float = 0.12) -> bool:
    """Repetition loop: a long text that compresses almost to nothing."""
    if len(text) < min_len:
        return False
    return len(zlib.compress(text.encode("utf-8"), 9)) / len(text.encode("utf-8")) < max_ratio


def new_quality() -> dict:
    return {"char_error_proxy": 0.0, "garbled": False, "parse_error": None, "duplicated_lines_removed": 0,
            "needs_retry": False, "retry_reasons": [], "notes": []}


def finish(q: dict, text: str, min_chars: int = 0) -> dict:
    """Fill char_error_proxy and decide needs_retry from the reasons collected so far."""
    q["char_error_proxy"] = max(q["char_error_proxy"], char_error_proxy(text))
    if q["char_error_proxy"] > 0.05:
        q["garbled"] = True
    if q["garbled"] and "garbled" not in q["retry_reasons"]:
        q["retry_reasons"].append("garbled")
    if q["parse_error"] and "parse_error" not in q["retry_reasons"]:
        q["retry_reasons"].append("parse_error")
    q["needs_retry"] = bool(q["retry_reasons"])
    return q

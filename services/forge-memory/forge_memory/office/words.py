"""Words as they come out of files: made safe to store, checked for rubbish, and typed text in old Hindi fonts turned into real letters."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable

from forge_ingest.triage import LEGACY_FONT, text_stats
from forge_ingest.vendor import krutidev

OLD_FONT = re.compile(r"kruti|dev[-_ ]?lys|k0?10\b", re.I)  # these share one keyboard, and there is a converter for it
_CONTROL = re.compile(r"[\x00-\x08\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\ufeff\ufffc\uffff]")
_BROKEN_WORD = re.compile(r"[\ufffe\u00ad]\n?")  # a word split at the end of a line
_STRANGE = re.compile(r"[\x00-\x08\x0e-\x1f\ue000-\uf8ff\ufffd\ufffe]")
_SPACE = re.compile(r"[ \t\u00a0]+")
_GAP_BEFORE_SIGN = re.compile(r"[ \t]+(?=[\u0900-\u0903\u093a-\u094f])")
_WORD = re.compile(r"[A-Za-z]{4,}")


def tidy(text: str) -> str:
    """Safe for the database and pleasant to read. Lines stay lines."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\v", "\n").replace("\x0c", "\n").replace("\u2028", "\n").replace("\u2029", "\n")
    text = _CONTROL.sub("", _BROKEN_WORD.sub("", text))
    lines = [_SPACE.sub(" ", line).strip() for line in unicodedata.normalize("NFC", text).split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def is_old_font(name: str | None) -> bool:
    return bool(name and OLD_FONT.search(name))


def has_no_converter(name: str | None) -> bool:
    return bool(name and LEGACY_FONT.search(name) and not OLD_FONT.search(name))


def from_old_font(text: str) -> str:
    return _GAP_BEFORE_SIGN.sub("", krutidev.to_unicode(text))


def join_runs(runs: Iterable[tuple[str, bool]]) -> str:
    """Typed runs (text, in an old font?) as one text. Neighbours in the old font are turned together: a sign may stand in the next run."""
    out, old = [], []
    for text, is_old in runs:
        if is_old:
            old.append(text)
            continue
        if old:
            out.append(from_old_font("".join(old)))
            old = []
        out.append(text)
    return "".join(out + ([from_old_font("".join(old))] if old else []))


def looks_old(text: str) -> bool:
    """Hindi typed in the old font under another name: its commonest words are easy to know."""
    words = text.split()
    hits = sum(word in krutidev._KRUTI_WORDS for word in words)
    return hits >= 5 and hits >= 0.04 * len(words) and hits > 2 * sum(word.lower() in krutidev._ENGLISH for word in words)


def is_rubbish(text: str) -> bool:
    """Letters that are there but say nothing: a broken font table. Without a word list, so only clear cases count."""
    solid = re.sub(r"[\s._=|–—-]+", "", text)  # dotted lines of a contents page are no rubbish
    if len(solid) < 20:
        return False
    if len(_STRANGE.findall(solid)) > 0.1 * len(solid) or sum(c.isalnum() or unicodedata.category(c)[0] == "M" for c in solid) < 0.3 * len(solid):
        return True
    stats = text_stats(text)
    if stats["deva_share"] >= 0.2:
        return stats["dep_start_rate"] > 0.05
    words = _WORD.findall(text)
    letters = "".join(words).lower()
    if len(letters) < 60:
        return False
    mixed = sum(not (w.islower() or w.isupper() or w[1:].islower()) for w in words)
    return sum(c in "aeiouy" for c in letters) < 0.15 * len(letters) or (len(words) >= 12 and mixed > 0.4 * len(words))

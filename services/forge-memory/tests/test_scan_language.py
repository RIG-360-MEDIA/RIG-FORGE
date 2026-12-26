"""An unclear English page must not be thrown away because the scan reader took it for Hindi."""

from __future__ import annotations

import pytest

pytest.importorskip("pypdfium2")

from forge_ingest.ocr import OcrResult  # noqa: E402
from forge_memory.read import scan  # noqa: E402
from forge_memory.read.numbers import Line  # noqa: E402

ENGLISH = ["No person shall erect any building without obtaining a permit", "The minimum front setback of the plot shall be three metres"]
NONSENSE = ["\u0915\u094d\u0937\u0924\u094d\u0930 \u0922\u0923\u0940 \u091d\u0920\u0935\u0902 \u0918\u0919\u0941 \u0920\u0922\u0940"] * 4


def lines(words):
    return tuple(Line(text, (0.1, 0.1 * n, 0.9, 0.1 * n + 0.05)) for n, text in enumerate(words, 1))


def reading(words, sure):
    return OcrResult(text="\n".join(words), confidence=sure, variant="plain", repeats_cut=0, digits_fixed=0), b"", lines(words)


def reader(monkeypatch, both, english):
    monkeypatch.setattr(scan, "_tesseract", lambda image, languages, program: english if languages == scan.ENGLISH else both)
    return scan._by_language(None, "hin+eng", "x")


def test_nonsense_hindi_is_read_again_in_english(monkeypatch):
    assert reader(monkeypatch, reading(NONSENSE, 32.9), reading(ENGLISH, 71.0))[2] == lines(ENGLISH)


def test_clear_hindi_stays_hindi(monkeypatch):
    assert reader(monkeypatch, reading(NONSENSE, 81.0), reading(ENGLISH, 90.0))[2] == lines(NONSENSE)


def test_unclear_hindi_is_not_made_english_by_letters_without_sense(monkeypatch):
    assert reader(monkeypatch, reading(NONSENSE, 32.9), reading(["xqz vbn wrt klp zzx qqw mnb vcx plk jhg"] * 3, 45.0))[2] == lines(NONSENSE)


def test_the_page_is_kept_when_only_the_picture_reader_can_read_it(monkeypatch):
    monkeypatch.setattr(scan, "put_behind", lambda image, found: b"")
    monkeypatch.setattr(scan, "_words", lambda behind: "\n".join(ENGLISH))
    page = scan._choose(8, None, reading(NONSENSE, 32.9), lines(ENGLISH))
    assert page is not None and not page.hindi
    assert scan._choose(8, None, reading(NONSENSE, 32.9), ()) is None

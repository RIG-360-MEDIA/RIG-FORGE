"""Indic-aware normalisation and tokenising for BM25 (gap C4, plan S2.4.1).

Same function for passages (index side) and questions (query side), so a word
typed one way matches the word stored another way.

Steps, each with its source:
- Unicode NFC, then nukta removed (क़ -> क, ज़मीन -> जमीन). Qdrant's word
  tokenizer splits precomposed nukta letters after NFC (R01 2.5), and bylaw
  PDFs spell the same word with and without it.
- Chandrabindu folded to anusvara (ँ -> ं): document-side nasal normalisation
  raised BM25 0.381 -> 0.404 in a Hindi/Gujarati retrieval study (R01 2.5,
  T3 evidence). Virama deletion and long-vowel folding (Lucene's
  HindiNormalizer) are NOT applied: contested upstream (lucene#14659), and they
  merge distinct words; decide by testing on our PDFs (R01 2.5).
- Devanagari digits to ASCII (२०० -> 200), zero-width joiners removed.
- Dotted abbreviations joined: F.A.R. -> far, एफ.ए.आर. / एफ0ए0आर0 -> एफएआर
  (bylaws write एफ0ए0आर0 with a zero for the dot; seen in the bylaws index).
- Hindi stopwords: Apache Lucene's list (Jacques Savoy, BSD), minus a few
  words that carry meaning in bylaws (own inference: वर्ग as in वर्ग मीटर,
  कुल "total", नीचे/अंदर "below/inside", नहीं "not").
- Hindi light stemmer: Ramanathan and Rao, as implemented in Lucene's
  HindiStemmer (Apache-2.0), ported below.
- English: lower case, small stopword list, Snowball English stemmer
  (snowballstemmer, required).
"""
from __future__ import annotations

import os
import re
import unicodedata
from functools import lru_cache

_NUKTA = "़"
_CHANDRABINDU = "ँ"
_ANUSVARA = "ं"
_ZW = dict.fromkeys(map(ord, "​‌‍﻿"), None)
_DEV_DIGITS = {ord("०") + i: ord("0") + i for i in range(10)}
# Precomposed nukta letters (U+0958-U+095F) and their base letters.
_NUKTA_LETTERS = {
    "क़": "क", "ख़": "ख", "ग़": "ग", "ज़": "ज",
    "ड़": "ड", "ढ़": "ढ", "फ़": "फ", "य़": "य",
}

# Dotted abbreviations. Latin: two or more "x." groups. Devanagari: two or more
# groups of 1-3 Devanagari characters each followed by "." or a zero (0 / ०).
_LATIN_ABBR = re.compile(r"\b(?:[A-Za-z]\.){2,}(?:[A-Za-z]\b\.?)?")
_DEV_ABBR = re.compile(r"(?:[ऀ-ॣॱ-ॿ]{1,3}[.0०]){2,}(?:[ऀ-ॣॱ-ॿ]{1,3}(?![ऀ-ॿ]))?")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def _is_word_char(ch: str) -> bool:
    # Letters and combining marks. Python's \w leaves out marks, so with it
    # Devanagari words split at every vowel sign (आवासीय -> आव, स, य).
    return unicodedata.category(ch)[0] in ("L", "M")


def split_tokens(text: str) -> list[str]:
    """Raw tokens: numbers (decimal part kept) and runs of letters + marks, any script."""
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if ch.isdigit() and ch.isascii():
            m = _NUMBER.match(text, i)
            out.append(m.group(0))
            i = m.end()
        elif _is_word_char(ch) and unicodedata.category(ch)[0] == "L":
            j = i + 1
            while j < n and _is_word_char(text[j]):
                j += 1
            out.append(text[i:j])
            i = j
        else:
            i += 1
    return out

_KEEP_HI = {"वर्ग", "वरग", "कुल", "नीचे", "अंदर", "नहीं", "नहिं"}

EN_STOPWORDS = frozenset("""
a an the of to in on for and or is are was were be been being what which who how
must shall should can could may might will would do does did this that these those
it its as at by from with than then there their per any all into up out about
""".split())


@lru_cache(maxsize=1)
def hindi_stopwords() -> frozenset:
    path = os.path.join(os.path.dirname(__file__), "stopwords_hi.txt")
    words = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            w = line.strip()
            if w and not w.startswith("#"):
                words.add(unicodedata.normalize("NFC", w))
    return frozenset(words - _KEEP_HI)


def normalize(text: str) -> str:
    """NFC, nukta removed, chandrabindu -> anusvara, digits ASCII, abbreviations joined, lower case."""
    t = unicodedata.normalize("NFC", text or "").translate(_ZW).translate(_DEV_DIGITS)
    t = "".join(_NUKTA_LETTERS.get(ch, ch) for ch in t).replace(_NUKTA, "").replace(_CHANDRABINDU, _ANUSVARA)
    t = _LATIN_ABBR.sub(lambda m: m.group(0).replace(".", ""), t)
    t = _DEV_ABBR.sub(lambda m: re.sub(r"[.0०]", "", m.group(0)), t)
    return t.lower()


def is_devanagari(token: str) -> bool:
    return any("ऀ" <= ch <= "ॿ" for ch in token)


# Lucene HindiStemmer suffixes (longest first), with the minimum word length
# for each group exactly as in the Java source.
_HI_SUFFIXES = [
    (6, ["ाएंगी", "ाएंगे", "ाऊंगी", "ाऊंगा", "ाइयाँ", "ाइयों", "ाइयां"]),
    (5, ["ाएगी", "ाएगा", "ाओगी", "ाओगे", "एंगी", "ेंगी", "एंगे", "ेंगे", "ूंगी", "ूंगा", "ातीं", "नाओं", "नाएं",
         "ताओं", "ताएं", "ियाँ", "ियों", "ियां"]),
    (4, ["ाकर", "ाइए", "ाईं", "ाया", "ेगी", "ेगा", "ोगी", "ोगे", "ाने", "ाना", "ाते", "ाती", "ाता", "तीं", "ाओं",
         "ाएं", "ुओं", "ुएं", "ुआं"]),
    (3, ["कर", "ाओ", "िए", "ाई", "ाए", "ने", "नी", "ना", "ते", "ीं", "ती", "ता", "ाँ", "ां", "ों", "ें"]),
    (2, ["ो", "े", "ू", "ु", "ी", "ि", "ा"]),
]


def stem_hindi(word: str) -> str:
    for min_len, suffixes in _HI_SUFFIXES:
        if len(word) > min_len:
            for s in suffixes:
                if word.endswith(s):
                    return word[: -len(s)]
    return word


@lru_cache(maxsize=1)
def _english_stemmer():
    # Required, not optional: passages and questions must be stemmed the same
    # way, or English terms stop matching (an index built with it and a query
    # tokenised without it would share no English tokens).
    import snowballstemmer  # BSD; pure Python
    return snowballstemmer.stemmer("english")


def stem_latin(word: str) -> str:
    if word.isdigit() or "." in word:
        return word
    return _english_stemmer().stemWord(word)


def tokenize(text: str) -> list[str]:
    """Normalised, stopword-free, stemmed tokens, in order (duplicates kept for term frequency)."""
    hi_stop = hindi_stopwords()
    out: list[str] = []
    for tok in split_tokens(normalize(text)):
        if tok[0].isdigit():
            out.append(tok)
            continue
        if is_devanagari(tok):
            if tok in hi_stop or len(tok) < 2:
                continue
            out.append(stem_hindi(tok))
        else:
            if tok in EN_STOPWORDS or len(tok) < 2:
                continue
            out.append(stem_latin(tok))
    return out

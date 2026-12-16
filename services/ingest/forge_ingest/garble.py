"""Garbled-text detector (plan P2 ST2.06.02), moved from the storage audit
(diagnosis/storage/scripts/garble.py). 22% of struct v1 prefixes carried a
garbled BIS SP 73 Hindi title (a broken legacy-font conversion); struct v2
asserts that no context prefix is garbled.

The TS port (lib/registry/garble.ts) filters garbled segments out of the
projection's context prefix; both run tests/fixtures/garble-cases.json.
"भिन" counts only when no Devanagari letter or sign follows it: with "\\b" a
virama or vowel sign (not word characters) made the real words विभिन्न and
भिन्न match, which stopped Hindi files in the S2.06 build."""
from __future__ import annotations

import re

# Fragments of the broken conversion of the BIS SP 73 Hindi title.
_GARB = re.compile("एिं|वनमााण|भिन(?![\u0900-\u097f\u200c\u200d])|वनयमािली|मानकीकृत\\s+वन")
# The same 3+ letter Devanagari run twice in a row, twice or more.
_DOUBLE = re.compile(r"([ऀ-ॿ]{3,})\1")


def garbled(text: str) -> bool:
    t = text or ""
    return bool(_GARB.search(t)) or len(_DOUBLE.findall(t)) >= 2


def count(texts) -> int:
    return sum(1 for t in texts if t and garbled(t))

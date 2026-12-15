"""Clause paths from the numbering grammar (plan P2 ST2.06.01; RC-S1, MC-06).

The struct v1 chunker left 3,160 clause paths empty, 1,231 ending in a bare
number ("3.2") and some with wrong ancestors (a 4.1 under 3.2). Here a
clause path is built from the numbering itself:

  chapter     CHAPTER 3 / Part II / Schedule / अध्याय          resets the stack
  number      3, 3.2, 3.2.4, Regulation 34 / नियम 5.1          a number pops every
                                                              number it does not extend
  paren_num   (1) (2)
  alpha       (a) (b)          "(i)" right after "(h)" is a letter
  roman       (i) (ii) (iv)
  heading     an unnumbered heading; names a bare number above it

A label is "<key> <first words of its title>". A marker with no title takes
the first words of the next text, so a leaf is never a bare number when text
follows. With no clause at all the path is "page:<n>/para:<k>", never empty.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

TITLE_WORDS = 8
LABEL_CHARS = 80

_CHAPTER = re.compile(
    r"^\s*(chapter|part|schedule|appendix|annex(?:ure)?|अध्याय|भाग|अनुसूची|परिशिष्ट)\b\s*[-–:.]?\s*"
    r"([0-9]{1,3}|[ivxlc]{1,6}|[a-z])?\b\.?\s*[-–:.]?\s*(.*)$",
    re.I | re.S,
)
_NUMBER = re.compile(
    r"^\s*(?:(?:clause|section|rule|regulation|reg\.?|bye-?law|para(?:graph)?|नियम|खण्ड|खंड|धारा|उपविधि|विनियम)\s*)?"
    r"(\d{1,3}(?:\.\d{1,3}){0,6})(?![\d%])\.?\s*[.):-]?\s*(.*)$",
    re.I | re.S,
)
_PAREN = re.compile(r"^\s*\(\s*([a-z]{1,2}|[ivxlc]{1,6}|\d{1,2})\s*\)\s*(.*)$", re.I | re.S)
_ROMAN = re.compile(r"^(?=[ivxlc]+$)c{0,3}(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$", re.I)
_BARE = re.compile(r"^[\d.\s]+$")

RANK = {"chapter": 0, "paren_num": 20, "alpha": 21, "roman": 22, "heading": 30}


@dataclass
class Marker:
    kind: str  # chapter | number | paren_num | alpha | roman | heading
    key: str
    title: str
    text: str = ""

    @property
    def rank(self) -> int:
        return 1 + self.key.count(".") if self.kind == "number" else RANK[self.kind]


def _words(s: str, n: int = TITLE_WORDS) -> str:
    return " ".join((s or "").split()[:n])


def _short(s: str, n: int = LABEL_CHARS) -> str:
    s = " ".join((s or "").split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def parse_marker(text: str) -> Marker | None:
    """The clause marker a block starts with, or None."""
    t = (text or "").strip()
    if not t:
        return None
    m = _CHAPTER.match(t)
    if m and (m.group(2) or m.group(1).isupper() or not m.group(1).isascii()):
        # "Part of the building" is a sentence; "PART" or "Part II" is a heading
        return Marker("chapter", (m.group(2) or "").lower(), _words(m.group(3)), t)
    m = _NUMBER.match(t)
    if m and int(m.group(1).split(".")[0]) > 0:
        title = m.group(2).strip()
        # "15 m wide road": a measurement, not a clause
        if title and re.match(r"^(?:m|mt|mtr|sq|sqm|square|metres?|meters?|%|percent|cm|ft|feet|times|hectares?|ha)\b", title, re.I):
            return None
        return Marker("number", m.group(1), _words(title), t)
    m = _PAREN.match(t)
    if m:
        key = m.group(1).lower()
        if key.isdigit():
            kind = "paren_num"
        elif _ROMAN.match(key) and (len(key) > 1 or key in "ivxlc"):
            kind = "roman"
        else:
            kind = "alpha"
        return Marker(kind, key, _words(m.group(2)), t)
    return None


def is_bare(label: str) -> bool:
    return bool(_BARE.match(label or ""))


def fallback_path(page: int, para: int) -> list:
    return [f"page:{max(1, int(page))}/para:{max(1, int(para))}"]


class ClauseStack:
    """The clause a block is in, by the numbering grammar."""

    def __init__(self):
        self.stack: list = []  # [Marker]

    def _resolve_letter_or_roman(self, m: Marker) -> Marker:
        # (i), (v), (x) right after the preceding letter are letters
        if m.kind == "roman" and len(m.key) == 1:
            prev = next((s for s in reversed(self.stack) if s.kind == "alpha"), None)
            if prev and len(prev.key) == 1 and ord(m.key) == ord(prev.key) + 1:
                return Marker("alpha", m.key, m.title, m.text)
        return m

    def push(self, m: Marker | None):
        if m is None:
            return
        m = self._resolve_letter_or_roman(m)
        if m.kind == "chapter":
            self.stack = [m]
            return
        if m.kind == "heading":
            leaf = self.stack[-1] if self.stack else None
            if leaf is not None and leaf.kind != "heading" and not leaf.title:
                leaf.title = _words(m.title)  # "7.1" then "Exits": one clause, "7.1 Exits"
                return
        while self.stack and self.stack[-1].kind != "chapter" and self.stack[-1].rank >= m.rank:
            self.stack.pop()
        if m.kind == "number":
            # wrong ancestors: a number stays only under numbers it extends
            while self.stack and self.stack[-1].kind == "number" and not m.key.startswith(self.stack[-1].key + "."):
                self.stack.pop()
        self.stack.append(m)

    def push_heading(self, text: str):
        self.push(Marker("heading", "", _words(text, 12), text))

    def title_pending(self) -> bool:
        return bool(self.stack) and self.stack[-1].kind != "heading" and not self.stack[-1].title

    def set_title(self, text: str):
        if self.title_pending():
            self.stack[-1].title = _words(text)

    def path(self) -> list:
        out = []
        for m in self.stack:
            if m.kind == "chapter":
                out.append(_short(m.text if not m.title or m.title in m.text else f"{m.text} {m.title}"))
            elif m.kind == "heading":
                out.append(_short(m.title))
            else:
                key = f"({m.key})" if m.kind in ("paren_num", "alpha", "roman") else m.key
                out.append(_short(f"{key} {m.title}".strip()))
        return out

    def ids(self) -> str:
        """"ch3/34/(2)": the clause id, for citations."""
        parts = []
        for m in self.stack:
            if m.kind == "chapter":
                parts.append(f"ch{m.key}" if m.key else "ch")
            elif m.kind == "number":
                parts.append(m.key)
            elif m.kind != "heading":
                parts.append(f"({m.key})")
        return "/".join(parts)

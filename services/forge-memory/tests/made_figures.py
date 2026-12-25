"""Made-up tables for the tests of the ready figures, and a stand-in for the model that names columns by the words above them."""

from __future__ import annotations

import re

from forge_memory.figures.cells import Table
from forge_memory.figures.labels import ABOUT, BY_COLUMN, BY_ROW, HOLDS, MADE_FOR, NOTHING, RULE, Column, Labels


def table(rows, heads=1, *, group=None, piece=1, **more):
    """rows: a list of lists. "^" is merged with the cell above, "<" with the cell to its left."""
    text, groups, n = [], [], 0
    for r, line in enumerate(rows):
        text.append([]), groups.append([])
        for c, cell in enumerate(line):
            if cell in ("^", "<"):
                text[r].append(text[r - 1][c] if cell == "^" else text[r][c - 1])
                groups[r].append(groups[r - 1][c] if cell == "^" else groups[r][c - 1])
            else:
                n += 1
                text[r].append(cell), groups[r].append(n)
    more = {"title": "Residential buildings", "only_for": "", "unit": "", "intro": "", "notes": (), **more}
    return Table(piece, heads=heads, rows=tuple(map(tuple, text)), group=tuple(map(tuple, groups)), **more)


def named(columns, rows=None, *, about=RULE, made_for=MADE_FOR[0], count=60):
    """columns: "plot size", or ("front gap", "use of the building") when the heading names a case."""
    return Labels(about, made_for, tuple(Column(*(one if isinstance(one, tuple) else (one, "everybody"))) for one in columns), {r: (rows or {}).get(r, BY_COLUMN) for r in range(count)})


WORDS = [("rear gap", r"\brear\b|पृष्ठ|पश्च|पीछे"), ("side gap", r"\bsides?\b|साइड|पार्श्व"), ("front gap", r"\bfront\b(?!age)|अग्र|सामने|आगे"), ("ground cover", r"coverage|आच्छादन"),
         ("floor area ratio", r"\bf\.?\s?a\.?\s?r\b|floor area ratio|\bfsi\b|एफ"), ("number of parking places", r"\becs\b|parking"), ("road width", r"road|street|मार्ग|सड़क"),
         ("plot size", r"plot|site|भूख|प्लॉट"), ("building height", r"height of building|building height|ऊँचाई|ऊंचाई"), ("greatest height", r"height"), ("use of the building", r"\buse\b|occupancy|type of building|category")]


class StandIn:
    """Answers in the asked form, from the words above the columns only."""

    name = "stand-in"

    def __init__(self) -> None:
        self.asked = []

    def ask(self, system, question, form, *, longest=1500):
        self.asked.append(question)
        if "columns" not in form["properties"]:
            return {letter: NOTHING for letter in form["properties"]}
        heads = dict(re.findall(r"^(column \d+): (.*)$", question, re.M))
        by_row = not any(self.name_of(text) in ("front gap", "rear gap", "floor area ratio", "ground cover", "greatest height") for text in heads.values())
        rows = {row: next((name for name in [self.name_of(first)] if name in HOLDS[:13]), BY_COLUMN) if by_row else BY_COLUMN
                for row, first in re.findall(r"^(row \d+) \| ([^|]*)", question, re.M)}
        named_rows = by_row and any(one != BY_COLUMN for one in rows.values())
        return {"about": RULE if named_rows or not by_row else ABOUT[-1], "made_for": MADE_FOR[0],
                "columns": {column: {"holds": BY_ROW if named_rows and n else self.name_of(text), "for": "everybody"} for n, (column, text) in enumerate(heads.items())}, "rows": rows}

    @staticmethod
    def name_of(text):
        return next((name for part in reversed(text.split(" / ")) for name, words in WORDS if re.search(words, part, re.I)), NOTHING)

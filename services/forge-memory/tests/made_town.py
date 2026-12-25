"""A made-up town with its rulebook, checked tables and later papers, for the tests of the ready figures."""

from __future__ import annotations

from made_figures import StandIn, table
from psycopg.types.json import Jsonb

from forge_memory.db import admin
from forge_memory.figures.run import run
from forge_memory.read.links import write
from forge_memory.search.figures import FigureShelf
from test_links import Linked
from test_paper_cards import part

HEADS = ["Plot size (sq m)", "Front (m)", "Rear (m)"]
ROWS = [HEADS, ["up to 100", "1.5", "1"], ["above 100 and up to 200", "3", "1.2"], ["above 200", "4.5", "3"]]
TITLE = "Table 7: Minimum setbacks for residential buildings"


def body_of(rows, title=TITLE):
    return "\n".join([title, *("| " + " | ".join(row) + " |" for row in rows)])


class Figures(Linked):
    def look(self, piece: int, rows=ROWS, title=TITLE, *, state="good", **more) -> None:
        one = table(rows, title=title)
        cells = {"heads": one.heads, "rows": one.rows, "group": one.group, "open": []}
        row = {"piece_id": piece, "state": state, "title": title, "readers": ["one", "two"], "body": body_of(rows, title), "cells": Jsonb(cells), "way": "test", "why": "" if state == "good" else "cells differ"} | more
        with self.login("worker") as con:
            con.execute(f"INSERT INTO table_look ({', '.join(row)}) VALUES ({', '.join('%s' for _ in row)}) ON CONFLICT (piece_id) DO UPDATE SET state = excluded.state, body = excluded.body, cells = excluded.cells, why = excluded.why, title = excluded.title",
                        tuple(row.values()))

    def rulebook(self, place: int, family: str, rows=ROWS, *, title=TITLE, role="main", dated="2017-01-01", before=(), **more) -> tuple[str, list[int]]:
        """One clause and one checked table. before: other pieces that stand in front."""
        paper, ids = self.written(*before, ("table", "12", "12. Setbacks", body_of(rows, title)))
        self.sort(paper, part(place, family, role, dated, len(ids), **more))
        self.look(ids[-1], rows, title)
        write(self.settings, self.database, [paper])
        return paper, ids

    def read(self, model=None, **more):
        with self.login("worker") as con:
            return run(con, model or StandIn(), tell=lambda _: None, **more)

    def ready(self, place: int, *types: str) -> list:
        with self.login("chat") as con:
            return FigureShelf(con).ready(self.seal(), place, types or ("rules.front_gap", "rules.rear_gap", "rules.side_gap", "rules.far"))

    def doubts(self, place: int, printed: str) -> list:
        """What stands beside the one ready figure with these words: (page, reason, cases)."""
        one, = (one for one in self.ready(place) if one.printed == printed)
        return [(doubt.page, doubt.why, list(doubt.cases)) for doubt in one.doubts]

    def rows(self, query: str, *values) -> list[tuple]:
        with admin(self.settings, self.database) as con:
            return con.execute(query, values).fetchall()

    def old(self, paper: str) -> set[str | None]:
        return {row[0] for row in self.rows("SELECT old_because FROM figure WHERE hash = %s", paper)}

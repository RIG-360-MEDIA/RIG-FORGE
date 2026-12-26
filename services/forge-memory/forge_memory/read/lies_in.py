"""Hangs the places of a law library where they belong: the town in its district, the ward in its city (town_names.LIES_IN).

    python -m forge_memory.read.lies_in <database>          say what would change
    python -m forge_memory.read.lies_in <database> --do     change it

Safe to run again. A place that is not in the library is left out, and a wider place with no paper of its own is never made up."""

from __future__ import annotations

import argparse

import psycopg

from ..config import Settings
from ..db import admin
from .town_names import INSIDE_OF


def moves(con: psycopg.Connection) -> list[tuple[int, int, str]]:
    """(place, wider place, words) for every place that hangs somewhere else than the list says."""
    rows = con.execute("SELECT t.id, t.name, i.inside FROM thing t LEFT JOIN place_in i ON i.place_id = t.id WHERE t.kind = 'place'").fetchall()
    names, up = {number: name for number, name, _ in rows}, {number: inside for number, _, inside in rows}

    def state_of(number: int) -> int:
        while up[number] is not None and up[up[number]] is not None:
            number = up[number]
        return number

    held = {(names[state_of(number)], names[number]): number for number in names}
    wanted = [(held.get((state, name)), held.get((state, wider)), f"{name} lies in {wider} ({state})") for state, inner in INSIDE_OF.items() for name, wider in inner.items()]
    return [(place, wider, words) for place, wider, words in wanted if place and wider and up[place] != wider]


def hang(con: psycopg.Connection) -> list[str]:
    done = []
    with con.transaction():
        con.execute("SELECT pg_advisory_xact_lock(hashtext('place_in'))")
        for place, wider, words in moves(con):
            if place in con.execute("SELECT place_up(%s)", (wider,)).fetchone()[0]:
                raise ValueError(f"that would be a circle: {words}")
            con.execute("UPDATE place_in SET inside = %s WHERE place_id = %s", (wider, place))
            con.execute("SELECT note_it('place', %s, %s, 'user:program places')", (place, f"lies in {wider}, from: list of towns in the program"))
            papers = [row[0] for row in con.execute("SELECT DISTINCT hash FROM paper_part WHERE newer IS NULL AND %s = ANY (place_up(place_id))", (place,))]
            con.execute("SELECT index_again(%s, 'its place hangs elsewhere now')", (papers,))  # the search index holds the wider places of every paper
            done.append(words)
    return done


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--do", action="store_true")
    args = parser.parse_args()
    with admin(Settings.from_env(), args.database, autocommit=True) as con:
        for words in hang(con) if args.do else [words for _, _, words in moves(con)]:
            print(words, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

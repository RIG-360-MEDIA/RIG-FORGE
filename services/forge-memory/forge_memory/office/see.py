"""Look at the pictures that are new, throw out the ones that show private papers, and keep the search copy the same as the database.

python -m forge_memory.office.see <firm database>
A photo of an identity card or a cheque may be called IMG_2001: its name does not tell, so its look decides. Such a picture is deleted at once and shown to nobody.
"""

from __future__ import annotations

import argparse
import hashlib
import sys
import time
from collections.abc import Callable, Iterator, Sequence
from typing import Protocol

import numpy as np
import psycopg
from qdrant_client import models as m

from ..config import Settings, kind_of
from ..db import login
from ..index.eyes import pack, unpack
from ..index.run import open_store
from ..index.store import MARKER_ID, IndexStore
from ..search.pictures import BUILD, LOOKS
from .listing import KINDS

PRIVATE = ("a photo of an Aadhaar card", "a photo of a PAN card", "a photo of a passport page", "a photo of a driving licence", "a photo of a voter identity card", "a photo of a bank cheque",
           "a photo of a bank card", "a scan of a bank statement", "a scan of a salary slip", "a passport size portrait photo of a person",
           "a stamp paper deed with portrait photos and fingerprints", "a payment receipt with an account number")
# What else a flat paper or a face in an office drive can be. Only a picture that is nearer to a private paper than to all of these is thrown out.
ORDINARY = ("a photo of a building", "a photo of a construction site", "an architectural drawing", "a floor plan", "a 3d render of a building", "a photo of a room", "a logo", "a map",
            "a page of a report", "a screenshot of a computer program", "a table with numbers", "a photo of furniture", "a photo of a material sample", "a photo of a group of people",
            "a hand drawn sketch", "a photo of a landscape with trees", "a letter from a government office", "a poster", "a photo of a machine", "a page of a catalogue")
NEAR = 0.01  # so close to a private paper that it goes too


class Looks(Protocol):
    name: str
    dims: int

    def words(self, texts: Sequence[str]) -> np.ndarray: ...

    def pictures(self, small: Sequence[bytes]) -> np.ndarray: ...


def private(looks: np.ndarray, papers: np.ndarray, others: np.ndarray) -> np.ndarray:
    return (looks @ papers.T).max(axis=1) + NEAR > (looks @ others.T).max(axis=1)


def look_at_new(con: psycopg.Connection, eyes: Looks, tell: Callable[[str], None] = print, batch: int = 64) -> tuple[int, int]:
    papers, others = eyes.words(PRIVATE), eyes.words(ORDINARY)
    seen, thrown, start = 0, 0, time.monotonic()
    while rows := con.execute("SELECT id, small FROM pictures_to_see(%s)", (batch,)).fetchall():
        looks = eyes.pictures([bytes(row[1]) for row in rows])
        bad = private(looks, papers, others)
        with con.transaction(), con.cursor() as cur:
            cur.executemany("SELECT picture_seen(%s, %s, %s, %s)", [(row[0], pack(look), eyes.name, bool(out)) for row, look, out in zip(rows, looks, bad, strict=True)])
        seen, thrown = seen + len(rows), thrown + int(bad.sum())
        if seen % 3200 < batch:
            tell(f"{seen} pictures, {thrown} thrown out, {time.monotonic() - start:.0f}s")
    return seen, thrown


def make(store: IndexStore, dims: int) -> None:
    client, name = store.client, store.collection
    if client.collection_exists(name):
        return store.check_home()
    client.create_collection(name, vectors_config={LOOKS: m.VectorParams(size=dims, distance=m.Distance.COSINE)})
    client.create_payload_index(name, "who", field_schema=m.PayloadSchemaType.KEYWORD, wait=True)
    client.upsert(name, [m.PointStruct(id=MARKER_ID, vector={}, payload={"marker": True, "home": store.home, "dims": dims})], wait=True)


def _wanted(con: psycopg.Connection, model: str) -> Iterator[list[tuple]]:
    after = 0
    while rows := con.execute("SELECT id, meaning, model, who, ending FROM pictures_seen(%s, 1000)", (after,)).fetchall():
        after = rows[-1][0]
        yield [row for row in rows if row[2] == model]


def kind_of_file(ending: str | None) -> str:
    return KINDS.get(ending or "", "picture")


def print_of(meaning: bytes) -> str:
    """A changed picture keeps its number; by this it is known that it looks different now."""
    return hashlib.sha256(bytes(meaning)).hexdigest()[:16]


def bring_up(con: psycopg.Connection, store: IndexStore, model: str) -> tuple[int, int, int]:
    """(pictures there, written, taken out). Everything is compared each time: there are few enough."""
    held: dict[int, tuple[list[str], str, str]] = {}
    offset = None
    while True:
        page, offset = store.client.scroll(store.collection, limit=2000, offset=offset, with_payload=["who", "kind", "print"], with_vectors=False)
        held.update({int(point.id): (sorted((point.payload or {}).get("who") or []), (point.payload or {}).get("kind") or "", (point.payload or {}).get("print") or "") for point in page if point.id != MARKER_ID})
        if offset is None:
            break
    there, written = set(), 0
    for rows in _wanted(con, model):
        there.update(row[0] for row in rows)
        new = [row for row in rows if held.get(row[0]) != (sorted(row[3]), kind_of_file(row[4]), print_of(row[1]))]
        if new:
            store.client.upsert(store.collection, [m.PointStruct(id=row[0], vector={LOOKS: unpack(row[1])}, payload={"who": sorted(row[3]), "kind": kind_of_file(row[4]), "print": print_of(row[1])}) for row in new], wait=True)
            written += len(new)
    gone = [number for number in held if number not in there]
    for start in range(0, len(gone), 1000):
        store.client.delete(store.collection, m.PointIdsList(points=gone[start:start + 1000]), wait=True)
    return len(there), written, len(gone)


def main(words: list[str] | None = None) -> int:
    from ..index.eyes import Eyes

    parser = argparse.ArgumentParser(prog="see", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    args = parser.parse_args(words)
    if kind_of(args.database) != "firm":
        print("NOTHING DONE: pictures belong to a firm's own database")
        return 2
    eyes = Eyes()
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        store = open_store(con, args.database, BUILD)
        make(store, eyes.dims)
        seen, thrown = look_at_new(con, eyes, lambda line: print(line, flush=True))
        there, written, gone = bring_up(con, store, eyes.name)
    print(f"DONE looked at {seen}, thrown out {thrown}; search copy: {there} pictures, {written} written, {gone} taken out")
    return 0


if __name__ == "__main__":
    sys.exit(main())

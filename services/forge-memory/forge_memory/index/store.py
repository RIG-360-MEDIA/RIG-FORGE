"""Everything that talks to the search engine. It holds ids, counters and filter fields, never the words of a file."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from typing import Any

from qdrant_client import QdrantClient, models as m

MEANING = "meaning"
WORDS = "words"
BUCKETS = 64
MARKER_ID = 0  # view numbers start at 1, so 0 is free for the marker point

FILTER_FIELDS: dict[str, m.PayloadSchemaType] = {
    "h": m.PayloadSchemaType.KEYWORD,
    "b": m.PayloadSchemaType.INTEGER,
    "n": m.PayloadSchemaType.INTEGER,
    "kind": m.PayloadSchemaType.KEYWORD,
    "who": m.PayloadSchemaType.KEYWORD,
    "roles": m.PayloadSchemaType.KEYWORD,
    "items": m.PayloadSchemaType.INTEGER,
    "things": m.PayloadSchemaType.INTEGER,
    "place": m.PayloadSchemaType.INTEGER,
    "places": m.PayloadSchemaType.INTEGER,
    "not_in": m.PayloadSchemaType.INTEGER,
    "family": m.PayloadSchemaType.KEYWORD,
    "standing": m.PayloadSchemaType.KEYWORD,
    "stage": m.PayloadSchemaType.KEYWORD,
    "from": m.PayloadSchemaType.INTEGER,
    "to": m.PayloadSchemaType.INTEGER,
}


class WrongHome(RuntimeError):
    """This index belongs to another database, for example the one a copy was restored from."""


@dataclass(frozen=True)
class Entry:
    view_id: int
    kind: str
    body_hash: str
    fields: dict[str, Any]


def bucket(file_hash: str) -> int:
    return hashlib.blake2b(file_hash.encode("utf8"), digest_size=1).digest()[0] % BUCKETS


def payload(file_hash: str, n: int, entry: Entry) -> dict[str, Any]:
    return {"h": file_hash, "b": bucket(file_hash), "n": n, "kind": entry.kind, "text": entry.body_hash, **entry.fields}


def same(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return json.dumps(a, sort_keys=True, default=str) == json.dumps(b, sort_keys=True, default=str)


def _match(key: str, value: Any) -> m.FieldCondition:
    return m.FieldCondition(key=key, match=m.MatchValue(value=value))


class IndexStore:
    def __init__(self, client: QdrantClient, collection: str, home: str) -> None:
        self.client = client
        self.collection = collection
        self.home = home

    def make(self, dims: int) -> None:
        """Make the collection once, marked with the database it belongs to."""
        if self.client.collection_exists(self.collection):
            self.check_home()
            self._ready_to_filter()
            return
        self.client.create_collection(
            self.collection,
            vectors_config={MEANING: m.VectorParams(size=dims, distance=m.Distance.COSINE)},
            sparse_vectors_config={WORDS: m.SparseVectorParams(modifier=m.Modifier.IDF)},
            on_disk_payload=True,
        )
        self._ready_to_filter()
        self.client.upsert(
            self.collection,
            [m.PointStruct(id=MARKER_ID, vector={}, payload={"marker": True, "home": self.home, "dims": dims})],
            wait=True,
        )

    def _ready_to_filter(self) -> None:
        """Every field we filter on is indexed, also one that came later than the collection."""
        there = self.client.get_collection(self.collection).payload_schema or {}
        for field, schema in FILTER_FIELDS.items():
            if field not in there:
                self.client.create_payload_index(self.collection, field, field_schema=schema, wait=True)

    def check_home(self) -> None:
        found = self.client.retrieve(self.collection, [MARKER_ID], with_payload=True)
        if not found or (found[0].payload or {}).get("home") != self.home:
            raise WrongHome(f"{self.collection} belongs to another database")

    def drop(self) -> None:
        self.check_home()
        self.client.delete_collection(self.collection)

    def put(self, file_hash: str, n: int, entries: Sequence[Entry], meanings: Sequence[Sequence[float]],
            words: Sequence[dict[int, float]]) -> None:
        """Write the entries of one file. A point that already has a newer counter is left alone by the engine."""
        points = [
            m.PointStruct(
                id=entry.view_id,
                vector={
                    MEANING: list(meaning),
                    WORDS: m.SparseVector(indices=list(sparse), values=list(sparse.values())),
                },
                payload=payload(file_hash, n, entry),
            )
            for entry, meaning, sparse in zip(entries, meanings, words, strict=True)
        ]
        older = m.Filter(must=[m.FieldCondition(key="n", range=m.Range(lte=n))])
        for start in range(0, len(points), 128):
            self.client.upsert(self.collection, points[start:start + 128], wait=True, update_filter=older)

    def drop_older(self, file_hash: str, n: int) -> None:
        """Take out what this file no longer has. Never touches a newer write."""
        self.client.delete(
            self.collection,
            m.FilterSelector(filter=m.Filter(must=[_match("h", file_hash), m.FieldCondition(key="n", range=m.Range(lt=n))])),
            wait=True,
        )

    def count(self) -> int:
        found = self.client.count(self.collection, exact=True).count
        return max(found - 1, 0)

    def points(self, bucket_no: int) -> Iterator[tuple[int, dict[str, Any]]]:
        offset = None
        while True:
            page, offset = self.client.scroll(
                self.collection, scroll_filter=m.Filter(must=[_match("b", bucket_no)]), limit=1000, offset=offset,
                with_payload=True, with_vectors=False,
            )
            for point in page:
                yield int(point.id), point.payload or {}
            if offset is None:
                return

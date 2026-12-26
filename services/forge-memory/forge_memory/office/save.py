"""One file of the drive into the firm's database: item, places, rights, version, and its reading with pages, pieces and search entries."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping, Sequence
from datetime import datetime, timezone

import psycopg
from psycopg.types.json import Jsonb

from ..read.save import language
from . import identity
from .batch import READER, READER_VERSION, Line
from .listing import OTHERS, PICTURES, Entry
from .pieces import Piece, heading_of, pieces_of
from .readers import Page, Read
from .rules import Rights, Rules, parts_of, strictest

HOW = {"typed": "text", "fixed": "font_fixed", "layer": "scan_read", "picture": "not_read", "skipped": "not_read", "empty": "text"}
STATE = {"ok": "ok", "partly": "partial", "name_only": "unsupported", "locked": "locked", "damaged": "damaged", "too_big": "unsupported", "too_slow": "unsupported"}
RECIPE = ("enrich", "office words", "1", "file name+folder+body")
SAME_FILE = 81  # number of the lock that lets two workers with the same file wait for each other

Place = tuple[str, str]


def fingerprint(entry: Entry) -> str:
    """Stands in for the fingerprint of the content, which we do not know. It changes when size or day change."""
    return hashlib.sha256(f"name only\n{entry.place}\n{entry.size}\n{entry.modified}".encode()).hexdigest()


def place_of(key: str) -> Place:
    server, _, path = key.partition("/")
    return server, "/" + path


class Projects:
    """Folders that a file on the server names as projects, with their numbers in the database."""

    def __init__(self, con: psycopg.Connection, given: Sequence[Mapping[str, str]], rules: Rules | Rights) -> None:
        self.table, self.unknown = {}, 0
        for one in given:
            ref = one.get("project") or f"drive:{one['server']}{one['prefix']}"
            who = list(rules.who(one["server"], one["prefix"]))
            number = con.execute("SELECT office_project(%s, %s, %s)", (ref, one["name"], who)).fetchone()[0]
            self.unknown += number is None
            if number is not None:
                self.table[one["server"].casefold(), parts_of(one["prefix"])] = number

    def of(self, place: Place) -> int | None:
        parts = parts_of(place[1])
        return next((self.table[key] for n in range(len(parts), 0, -1) if (key := (place[0].casefold(), parts[:n])) in self.table), None)


class Saver:
    def __init__(self, loader: psycopg.Connection, worker: psycopg.Connection, rules: Rules | Rights, listed: frozenset[str], projects: Projects | None = None) -> None:
        """listed: every place that is on the drive now."""
        self.loader, self.worker, self.rules, self.projects, self.listed = loader, worker, rules, projects, listed
        self.source = loader.execute("SELECT id FROM source WHERE kind = 'office_drive'").fetchone()[0]
        worker.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING", RECIPE)
        self.recipe = worker.execute("SELECT id FROM recipe WHERE (step, name, version, settings_hash) = (%s, %s, %s, %s)", RECIPE).fetchone()[0]

    def save(self, line: Line, told: str | Sequence[str] = "") -> str:
        """What happened, in words that can be counted. Rights are set before any word is stored.
        told: for a file that is not opened as a document, what is said about it (names.py, insides.py)."""
        places = tuple(dict.fromkeys(line.places))
        ours = strictest(self.rules.who(*place) for place in places)
        if not ours:
            return "closed folder"
        if line.entry.place not in self.listed:
            return "no longer in the list"
        if any(identity.by_name(path) for _, path in places) or (line.read is not None and _is_identity(line.read)):
            return "identity paper"
        with self.loader.transaction():
            self.loader.execute("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (SAME_FILE, line.hash))
            stopped = self._item(line, places, ours)
        if stopped or line.read is None:
            return stopped or "new names or places"
        return self._reading(line, told)

    def _item(self, line: Line, places: Sequence[Place], ours: tuple[str, ...]) -> str:
        """Empty when the words may follow; otherwise the reason why this line ends here."""
        con = self.loader
        item = self._known(line, places)
        last = con.execute("SELECT hash, seen_at FROM item_version WHERE item_id = %s ORDER BY id DESC LIMIT 1", (item,)).fetchone() if item else None
        bare = last is not None and line.read is not None and last[0] == fingerprint(line.entry)  # so far only its name: the content of the same day is never older
        if last and not bare and last[0] != line.hash and last[1].timestamp() >= line.at:
            return "older than what we have"
        both = strictest((ours, line.who))
        if item is None and not both:
            return "closed folder"
        if line.read is None and not con.execute("SELECT 1 FROM original WHERE hash = %s", (line.hash,)).fetchone():
            return "its words were never sent"
        entry, details = line.entry, _details(line)
        if item is None:
            item = con.execute("INSERT INTO item (type_id, title, details) VALUES ('office.file', %s, %s) RETURNING id", (_title(entry), Jsonb(details))).fetchone()[0]
        elif line.read is not None:
            con.execute("UPDATE item SET title = %s, details = %s WHERE id = %s AND (title, details) IS DISTINCT FROM (%s, %s)",
                        (_title(entry), Jsonb(details), item, _title(entry), Jsonb(details)))
        con.execute("SELECT office_place(%s, %s)", (item, [server + path for server, path in places]))
        self._limit(item, None if both == ours else line.who, line.at)
        self._rights(item, line.hash, ours)
        if self.projects is not None:
            con.execute("SELECT office_scope(%s, %s)", (item, self.projects.of((entry.server, entry.path))))
        if not last or last[0] != line.hash:
            con.execute("INSERT INTO original (hash, place, media, bytes) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                        (line.hash, entry.place, entry.ending or "unknown", entry.size))
            con.execute("INSERT INTO item_version (item_id, hash, file_date, seen_at) VALUES (%s, %s, %s, %s)",
                        (item, line.hash, datetime.fromtimestamp(entry.modified, timezone.utc), datetime.fromtimestamp(line.at, timezone.utc)))
        return ""

    def _known(self, line: Line, places: Sequence[Place]) -> int | None:
        """The item at one of these places, or the item of the same file whose own places are all gone: then it has moved."""
        keys = [server + path for server, path in places]
        rows = dict(self.loader.execute("SELECT source_key, item_id FROM item_place WHERE source_id = %s AND source_key = ANY(%s)", (self.source, keys)).fetchall())
        if rows:
            item = rows.get(line.entry.place) or min(rows.values())
            return item if self._is_whole(item, line.hash, keys) else None
        moved: dict[int, bool] = {}
        for item, key in self.loader.execute(
                "SELECT p.item_id, p.source_key FROM item_version v JOIN item_place p ON p.item_id = v.item_id AND p.source_id = %s WHERE v.hash = %s "
                "AND v.id = (SELECT max(n.id) FROM item_version n WHERE n.item_id = v.item_id)", (self.source, line.hash)):
            moved[item] = moved.get(item, True) and key not in self.listed
        return min((item for item, gone in moved.items() if gone), default=None)

    def _is_whole(self, item: int, file_hash: str, keys: Sequence[str]) -> bool:
        """False when only one of two copies was changed: the other place still holds the old content, so the changed one is a file of its own."""
        last = self.loader.execute("SELECT hash FROM item_version WHERE item_id = %s ORDER BY id DESC LIMIT 1", (item,)).fetchone()
        others = [key for (key,) in self.loader.execute("SELECT source_key FROM item_place WHERE item_id = %s AND gone_at IS NULL", (item,)) if key not in keys]
        return last is None or last[0] == file_hash or not any(key in self.listed for key in others)

    def _limit(self, item: int, who: tuple[str, ...] | None, at: float) -> None:
        """What the reading half allows less than our rules; None when nothing. Packets may come in any order: the newest word counts, and the limit when two are as new."""
        self.loader.execute("INSERT INTO office_limit AS l (item_id, who, told) VALUES (%s, %s, %s) ON CONFLICT (item_id) "
                            "DO UPDATE SET who = EXCLUDED.who, told = EXCLUDED.told WHERE EXCLUDED.told > l.told "
                            "OR (EXCLUDED.told = l.told AND l.who IS NULL AND EXCLUDED.who IS NOT NULL)",
                            (item, None if who is None else list(who), datetime.fromtimestamp(at, timezone.utc)))

    def _rights(self, item: int, file_hash: str, who: tuple[str, ...]) -> None:
        """Files with the same content share their words, so the strictest place of all of them decides for all of them."""
        same: dict[int, list[Place]] = {}
        for other, key in self.loader.execute("SELECT item_id, source_key FROM item_place WHERE source_id = %s AND gone_at IS NULL AND (item_id = %s OR item_id IN "
                                              "(SELECT item_id FROM item_version WHERE hash = %s))", (self.source, item, file_hash)):
            if key in self.listed:
                same.setdefault(other, []).append(place_of(key))
        limits = dict(self.loader.execute("SELECT item_id, who FROM office_limit WHERE who IS NOT NULL AND item_id = ANY(%s)", (list(same),)).fetchall())
        who = strictest([who, *(self.rules.who(*place) for places in same.values() for place in places), *(tuple(names) for names in limits.values())])
        for one in sorted({item, *same}):
            self.loader.execute("SELECT office_access(%s, %s)", (one, list(who)))

    def _reading(self, line: Line, told: str | Sequence[str] = "") -> str:
        con, read = self.worker, line.read
        with con.transaction():
            con.execute("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (SAME_FILE + 1, line.hash))
            there = con.execute("SELECT reader, reader_version FROM reading WHERE hash = %s AND live", (line.hash,)).fetchone()
            if there and (there[0] != READER or there[1] == READER_VERSION):
                return "nothing new"  # also when a slower reader has already done it better
            save_reading(con, line, self.recipe, told)
            state = STATE[read.state]
            con.execute("SELECT set_state(%s, %s, %s, %s)", (line.hash, line.entry.kind, state, "; ".join(read.problems)[:500] or None))
        return "loaded" if any(page.text for page in read.pages) or read.tables else "by name only"


def _is_identity(read: Read) -> bool:
    return identity.look([page.text for page in read.pages])[0]


def _title(entry: Entry) -> str:
    if entry.name in (PICTURES, OTHERS) and entry.folders:
        return f"{'Pictures' if entry.name == PICTURES else 'Other files'} in {entry.folders[-1]}"[:500]
    return entry.name[:500]


def _details(line: Line) -> dict:
    read, day = line.read, datetime.fromtimestamp(line.entry.modified, timezone.utc).date().isoformat()
    waiting = sum(page.kind in ("picture", "skipped") for page in read.pages) if read else 0
    return {"kind": line.entry.kind, "folder": " / ".join(line.entry.folders)[:2000], "dated": day,
            "pages": len(read.pages) if read else 0, "waiting": waiting}


def save_reading(con: psycopg.Connection, line: Line, recipe: int, told: str | Sequence[str] = "") -> int:
    """Pages, pieces, their places and one search entry each. The reading is put to use at the very end, so half of one is never seen."""
    pages = line.read.pages or (Page(1, "skipped"),)
    pieces, heading = [Piece("name", one, 1) for one in ([told] if isinstance(told, str) else told)] if told else pieces_of(line.entry, line.read), heading_of(line.entry)
    again = con.execute("SELECT coalesce(max(again) + 1, 0) FROM reading WHERE hash = %s AND reader = %s AND reader_version = %s",
                        (line.hash, READER, READER_VERSION)).fetchone()[0]
    reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file, again) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                          (line.hash, READER, READER_VERSION, len(pages), again)).fetchone()[0]
    with con.cursor() as cur:
        cur.executemany("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, %s)", [(reading, page.n, HOW[page.kind]) for page in pages])
        cur.executemany("INSERT INTO piece (reading_id, seq, kind, heading, body, lang) VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                        [(reading, n, piece.kind, heading, piece.body, language(piece.body)) for n, piece in enumerate(pieces, 1)], returning=True)
        ids = []
        while True:
            ids.append(cur.fetchone()[0])
            if not cur.nextset():
                break
        cur.executemany("INSERT INTO piece_place (piece_id, page, sheet, cell_range) VALUES (%s, %s, %s, %s)",
                        [(number, piece.page, piece.sheet, piece.cells) for number, piece in zip(ids, pieces, strict=True)])
        views = []
        for number, piece in zip(ids, pieces, strict=True):
            body = f"{heading}\n{piece.body}"
            views.append((number, "card" if told else "table" if piece.kind == "table" else "text", body, hashlib.sha256(body.encode()).hexdigest(), language(piece.body), recipe))
        cur.executemany("INSERT INTO view (piece_id, kind, body, body_hash, lang, recipe_id) VALUES (%s, %s, %s, %s, %s, %s)", views)
    con.execute("SELECT use_reading(%s)", (reading,))
    return reading

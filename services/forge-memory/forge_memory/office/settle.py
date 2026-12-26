"""A look at the rights of every file of the drive that we hold: folders that were closed, files that moved or went away.

It runs before anything is loaded and again at the end, so a folder that is closed today is closed at once, not when its files are read again."""

from __future__ import annotations

from collections import Counter

import psycopg

from .rules import Rights, Rules, strictest
from .save import Place, place_of

FEW, SHARE = 20, 0.1  # more files gone than this looks like a broken list, and a person must say that it is right


class TooManyGone(RuntimeError):
    """The list of the drive misses many files that we know."""


def _places(con: psycopg.Connection, source: int, listed: frozenset[str] | None) -> tuple[dict[int, list[Place]], list[str], int]:
    """(living places of each file, places that are no longer in the list, places that came back). Without a list: every place we know of."""
    living: dict[int, list[Place]] = {item: [] for (item,) in con.execute("SELECT id FROM item WHERE type_id = 'office.file' AND deleted_at IS NULL")}
    gone, back = [], 0
    for item, key, was_gone in con.execute("SELECT item_id, source_key, gone_at IS NOT NULL FROM item_place WHERE source_id = %s", (source,)):
        if key in listed if listed is not None else not was_gone:
            living.setdefault(item, []).append(place_of(key))
            back += was_gone
        elif not was_gone:
            gone.append(key)
    return living, gone, back


def settle(con: psycopg.Connection, rules: Rules | Rights, listed: frozenset[str], *, many_gone_is_right: bool = False, sweep: bool = True) -> Counter:
    source, started = con.execute("SELECT id, now() FROM source WHERE kind = 'office_drive'").fetchone()
    living, gone, back = _places(con, source, listed)
    lost = sum(not places for places in living.values())
    if lost > FEW and lost > SHARE * len(living) and not many_gone_is_right:
        closed = _give(con, _who(con, rules, _places(con, source, None)[0]), only_less=True)  # what the rules close is closed all the same
        raise TooManyGone(f"{lost} of {len(living)} files are not in the list. Closed by the rules: {closed['closed']}")
    counts = Counter({"files looked at": len(living)}) + _give(con, _who(con, rules, living))
    if sweep and (gone or back):  # what is gone twice, some hours apart, is taken out by the database's own careful rule
        known = [server + path for places in living.values() for server, path in places]
        counts[f"gone from the drive: {con.execute('SELECT end_sweep(%s, %s, %s)', (source, started, known)).fetchone()[0]}"] = len(gone)
    return counts


def _who(con: psycopg.Connection, rules: Rules | Rights, living: dict[int, list[Place]]) -> dict[int, tuple[str, ...]]:
    """The strictest of its places, and of all files with the same content: they share their words."""
    limits = dict(con.execute("SELECT item_id, who FROM office_limit WHERE who IS NOT NULL").fetchall())
    own = {item: strictest([*(rules.who(*place) for place in places), *([tuple(limits[item])] if item in limits else [])]) for item, places in living.items() if places}
    same: dict[str, list[int]] = {}
    for item, file_hash in con.execute("SELECT DISTINCT item_id, hash FROM item_version WHERE item_id = ANY(%s)", (list(living),)):
        same.setdefault(file_hash, []).append(item)
    who = {item: own.get(item, ()) for item in living}
    for items in same.values():
        here = [item for item in items if item in own]
        if len(here) > 1:
            strict = strictest(own[item] for item in here)
            who.update({item: strictest((who[item], strict)) for item in here})
    return who


def _give(con: psycopg.Connection, who: dict[int, tuple[str, ...]], *, only_less: bool = False) -> Counter:
    counts: Counter = Counter()
    for item, names in sorted(who.items()):
        if con.execute("SELECT office_access(%s, %s, %s)", (item, list(names), only_less)).fetchone()[0]:
            counts["rights changed" if names else "closed"] += 1
    return counts

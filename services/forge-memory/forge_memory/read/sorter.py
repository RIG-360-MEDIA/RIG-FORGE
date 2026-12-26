"""Sort all read papers of a state: cards first, then one name per rule, then places, then the search entries.

Every raw result is kept in a folder, so a stopped run goes on where it was, and every card can be explained later."""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import date
from pathlib import Path
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from . import cards, places, save
from .ask import Model, OwnModel
from .cards import Card, same_name, same_rule

log = logging.getLogger("forge.sort")
VERSION = "1"
KIND_WORDS = {"main": "", "consolidated": "with changes worked in", "change": "change", "other": "other paper", "notice": "notice"}


def recipe_of(model: Model) -> tuple[str, str, str, str]:
    prompts = "\n".join((cards.SYSTEM_ONE, cards.SYSTEM_TWO, cards.SYSTEM_START, cards.SYSTEM_TOUCH, json.dumps(cards.CARD_FORM, sort_keys=True)))
    return "card", f"paper sorter, {model.name}", VERSION, hashlib.sha256(prompts.encode()).hexdigest()[:16]


def page_texts(con: psycopg.Connection, file_hash: str) -> dict[int, str]:
    rows = con.execute(
        "SELECT l.page, string_agg(coalesce(nullif(p.heading, '') || E'\\n', '') || p.body, E'\\n' ORDER BY p.seq) "
        "FROM piece p JOIN reading r ON r.id = p.reading_id JOIN piece_place l ON l.piece_id = p.id "
        "WHERE r.hash = %s AND r.live AND p.kind <> 'page' GROUP BY l.page", (file_hash,)).fetchall()
    whole = con.execute(
        "SELECT l.page, p.body FROM piece p JOIN reading r ON r.id = p.reading_id JOIN piece_place l ON l.piece_id = p.id "
        "WHERE r.hash = %s AND r.live AND p.kind = 'page'", (file_hash,)).fetchall()
    return {**dict(rows), **dict(whole)}  # a page that is also stored whole is best read whole


def family_names(mains: Sequence[str], others: Sequence[str]) -> dict[str, str]:
    """One name for a rule in all its papers. A change takes the name of the rule it changes, if exactly one fits."""
    names: dict[str, str] = {}
    leaders: list[str] = []
    for name in mains:
        leader = next((there for there in leaders if same_rule(there, name)), None)
        if leader is None:
            leaders.append(name)
        names[name] = leader or name
    for name in others:
        if name in names:
            continue
        fits = [there for there in leaders if same_name(there, name)]
        exact = [there for there in fits if same_name(name, there) and len(name.split()) >= len(there.split()) - 1]
        fits = exact or fits
        names[name] = fits[0] if len(fits) == 1 else name
    return names


def label(place: str, family: str, role: str, dated: str | None) -> str:
    kind = KIND_WORDS[role]
    return " | ".join(part for part in (place, family, f"{kind} of {dated}" if kind and dated else kind or dated) if part)


def sort_all(settings: Settings, database: str, state: str, model: Model, keep: Path, workers: int = 2,
             only: Sequence[str] = ()) -> dict[str, list[Card]]:
    """only: the beginnings of the fingerprints to sort; empty means every paper of the state."""
    with login(settings, database, "worker", autocommit=True) as con:
        todo = [r[0] for r in con.execute(
            "SELECT DISTINCT r.hash FROM reading r JOIN item_version v ON v.hash = r.hash JOIN item i ON i.id = v.item_id "
            "WHERE r.live AND i.details ->> 'state' = %s ORDER BY 1", (state,)) if not only or r[0].startswith(tuple(only))]
        texts = {h: page_texts(con, h) for h in todo}
    keep.mkdir(parents=True, exist_ok=True)
    mark = "-".join(recipe_of(model)[2:])

    def one(file_hash: str) -> list[Card]:
        kept = keep / f"{file_hash}.{mark}.json"
        if kept.exists():
            return [_card(row) for row in json.loads(kept.read_text(encoding="utf8"))]
        found = cards.sort_paper(texts[file_hash], model) if texts[file_hash] else []
        if not any(doubt.startswith("no reading") for card in found for doubt in card.doubts):  # a model that was away is asked again next time
            kept.write_text(json.dumps([asdict(card) for card in found], ensure_ascii=False, indent=1, default=str), encoding="utf8")
        print(f"sorted {file_hash[:10]} " + "; ".join(f"p{c.start}-{c.end} {c.role}/{c.stage}{'' if c.agreed else ' NOT SURE'}" for c in found), flush=True)
        return found

    with ThreadPoolExecutor(workers) as pool:
        return dict(zip(todo, pool.map(one, todo), strict=True))


def _card(row: Mapping[str, Any]) -> Card:
    days = {name: date.fromisoformat(row[name]) if row[name] else None for name in ("dated", "starts", "text_date")}
    lists = {name: tuple(row[name]) for name in ("proof", "replaces", "touches", "not_in", "doubts")}
    return Card(**{**row, **days, **lists})


def store(settings: Settings, database: str, state: str, found: Mapping[str, Sequence[Card]], recipe: tuple[str, str, str, str], *, names_are_clean: bool = False) -> int:
    """Cards, places and search entries into the library. A paper whose card a person has decided is left alone.

    names_are_clean: the cards already use one name per law, so nothing that only looks alike is taken as the same."""
    every = [card for some in found.values() for card in some if card.stage != "not_a_law"]
    mains = [card.rule_name for card in every if card.role in ("main", "consolidated") and card.rule_name]
    names = {} if names_are_clean else family_names(mains, [card.rule_name for card in every] + [r["name"] for card in every for r in card.replaces])
    with login(settings, database, "loader", autocommit=True) as con:
        known = places.add_states(con)
        numbers, shown, left_out = {}, {}, {}
        known.setdefault(places.COUNTRY, con.execute("SELECT add_place(%s, NULL, %s)", (places.COUNTRY, places.SAID_IN)).fetchone()[0])
        here = {state: known[state], places.COUNTRY: known[places.COUNTRY]}

        def place(name: str, file_hash: str) -> tuple[int, str]:
            number, name = places.find_place(name, state, here)
            if number is None:
                number = con.execute("SELECT add_place(%s, %s, %s)", (name, known[state], f"official paper {file_hash[:16]}")).fetchone()[0]
                here[name] = number
            return number, name

        for file_hash, some in found.items():
            for card in some:
                key = (file_hash, card.start)
                numbers[key], shown[key] = place(card.place, file_hash)
                left_out[key] = [{"place": place(row["name"], file_hash)[0], "page": row["page"], "words": row["words"]} for row in card.not_in]
    done = 0
    with login(settings, database, "worker", autocommit=True) as con:
        con.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING", recipe)
        recipe_id = con.execute("SELECT id FROM recipe WHERE (step, name, version, settings_hash) = (%s, %s, %s, %s)", recipe).fetchone()[0]
        for file_hash, some in found.items():
            if not some:
                continue
            parts = [{**_part(card, numbers[(file_hash, card.start)], names), "not_in": left_out[(file_hash, card.start)]} for card in some]
            try:
                con.execute("SELECT save_parts(%s, %s, %s)", (file_hash, Jsonb(parts), recipe_id))
            except psycopg.errors.RaiseException as problem:
                if "a person has decided" not in str(problem):
                    raise
                print(f"kept as a person decided: {file_hash[:10]}", flush=True)
            labels = {card.start: label(shown[(file_hash, card.start)], names.get(card.rule_name, card.rule_name) or card.title, card.role,
                                        str(card.dated) if card.dated else None) for card in some}
            save.make_views(con, file_hash, label=labels)
            done += 1
    return done


def _part(card: Card, place: int, names: Mapping[str, str]) -> dict[str, Any]:
    def day(value: date | None) -> str | None:
        return value.isoformat() if value else None

    return {
        "from": card.start, "to": card.end, "place": place, "family": names.get(card.rule_name, card.rule_name) or card.title, "role": card.role,
        "stage": card.stage, "title": card.title, "number": card.number, "dated": day(card.dated), "starts": day(card.starts),
        "text_date": day(card.text_date), "agreed": card.agreed, "proof": list(card.proof) + [{"field": "doubt", "words": d} for d in card.doubts],
        "replaces": [{"family": names.get(r["name"], r["name"]), "page": r["page"], "words": r["words"]} for r in card.replaces],
        "touches": list(card.touches), "notes": list(card.notes),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("states", nargs="+")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--only", nargs="*", default=[], help="beginnings of fingerprints; the cards are made and kept, not stored")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    settings, model = Settings.from_env(), OwnModel.from_env()
    for state in args.states:
        found = sort_all(settings, args.database, state, model, Path(os.environ["FORGE_WORK_DIR"]) / "cards" / state, args.workers, args.only)
        if args.only:
            continue
        done = store(settings, args.database, state, found, recipe_of(model))
        print(f"DONE {state}: {done} papers, {sum(len(c) for c in found.values())} cards", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

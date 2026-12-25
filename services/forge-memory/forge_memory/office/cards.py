"""Write a card for every office file, tie files to the projects of the app, and find the newest versions.

python -m forge_memory.office.cards <firm database> [--projects list.json] [--left left.jsonl]
It reads only what the database already holds, so a paper that was held back has no card. It asks no model. It prints counts, never names.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings, kind_of
from ..db import login
from .card_rules import GUESS, Field, FileFacts, best, card_of, line_of
from .cards_links import Paper, links_of
from .listing import Entry
from .names import PROGRAM, size
from .projects import FileSeen, Project, Tie, read_projects, vote
from .save import fingerprint, place_of
from .versions import Saving, Version, newest_of

BATCH = 500
# What a program could not find is left for a model to fill later: field -> the kinds of file where it matters (None: all).
FOR_AI = {"doc_type": None, "project": None, "client": None, "site_address": None, "stage": None, "date_on_paper": {"pdf", "word", "excel", "drawing", "slides"},
          "sheet_number": {"drawing"}, "sheet_title": {"drawing"}, "subject": {"drawing", "picture"}, "scale": {"drawing"}, "made_by": {"drawing"}}


@dataclass
class Held:
    """One file as read from the database, and its card so far."""

    facts: FileFacts
    server: str
    card: list[Field]
    real: bool  # its fingerprint is of the content, not only of name, size and day
    hash: str = ""


def folder_of(server: str, folders: Sequence[str]) -> str:
    """The folder that is asked about once: at most three deep, where the drive names its projects and clients."""
    return "/".join((server, *folders[:3]))


def with_ai(held: dict[int, Held], by_hash: dict[str, list[Field]], by_folder: dict[str, list[Field]]) -> None:
    """A folder's answer only where the file says nothing; copies share their answers because they share their fingerprint."""
    for one in held.values():
        there = {f.field for f in one.card}
        folder = [f for f in by_folder.get(folder_of(one.server, one.facts.folders), ()) if f.field not in there]
        one.card = best([*one.card, *by_hash.get(one.hash, ()), *folder])


def _facts(row: tuple) -> Held:
    item, title, kind, folder, file_hash, changed, bytes_, place, places, copies, pages, not_read = row
    server, path = place_of(place)
    facts = FileFacts(title, tuple(part for part in folder.split(" / ") if part), kind or "other", tuple((page, body) for page, body in pages),
                      changed.date() if changed else None, bytes_)
    real = not (changed and bytes_ is not None and file_hash == fingerprint(Entry(server, path, bytes_, int(changed.timestamp()))))
    return Held(facts, server, best([*card_of(facts), *_about_the_file(facts, place, places, copies, real, file_hash, len(pages), not_read)]), real, file_hash)


def _about_the_file(f: FileFacts, place: str, places: int, copies: int, real: bool, file_hash: str, pieces: int, not_read: int) -> list[Field]:
    found = [Field("name", f.name, "drive list", 1.0), Field("folder", " / ".join(f.folders) or "top", "drive list", 1.0),
             Field("kind", f.kind, "drive list", 1.0), Field("fingerprint", file_hash, "fingerprint", 1.0 if real else 0.5)]
    if f.size is not None:
        found.append(Field("size", size(f.size), "drive list", 1.0))
    if f.ending in PROGRAM:
        found.append(Field("program", PROGRAM[f.ending], "drive list", 0.9))
    if real and copies > 1:
        found.append(Field("exact_copies", str(copies - 1), "fingerprint", 1.0))
    elif places > 1:  # the same name and size at another place: most likely a copy
        found.append(Field("exact_copies", str(places - 1), "drive list", 0.6))
    opened = real and pieces > 0
    how = f"{not_read} pages not read" if opened and not_read else "read" if opened else "only its name is known"
    found.append(Field("read_how", how, "program", 1.0))
    return found


def read_all(con: psycopg.Connection) -> dict[int, Held]:
    held: dict[int, Held] = {}
    after = 0
    while rows := con.execute("SELECT * FROM card_input(%s, %s)", (after, BATCH)).fetchall():
        for row in rows:
            held[row[0]] = _facts(row)
        after = rows[-1][0]
    return held


def _seen(item: int, one: Held) -> FileSeen:
    said = {f.field: f.value for f in one.card}
    text = " ".join(body for _, body in one.facts.pages)[:4000]
    return FileSeen(item, one.server, one.facts.folders, one.facts.name, text, said.get("client", ""), said.get("site_address", ""), said.get("project_line", ""))


def _with_project(card: list[Field], ties: Sequence[Tie], projects: dict[str, Project]) -> list[Field]:
    """The project, and what the app knows of it where the file itself says nothing."""
    if not ties:
        return card
    top = max(tie.sure for tie in ties)
    shown = [tie for tie in ties if (tie.sure >= GUESS) == (top >= GUESS)]  # facts, or if there is none, the guesses
    source = {"folder": "folder", "name": "name", "title block": "title block", "a person": "a person"}.get(shown[0].source, "words inside")
    more = [Field("project", "; ".join(projects[tie.ref].name for tie in shown), source, min(tie.sure for tie in shown))]
    if len(shown) == 1:
        p = projects[shown[0].ref]
        said = {f.field for f in card}
        more += [Field(name, value, "app list", shown[0].sure) for name, value in
                 (("client", p.client), ("site_address", p.address), ("town", p.town), ("plot_number", p.plot)) if value and name not in said]
    return best([*card, *more])


def _with_version(card: list[Field], version: Version | None) -> list[Field]:
    if version is None:
        return card
    source = {"revision": "name", "date in the name": "name", "day of the file": "drive list"}[version.why]
    return best([*card, Field("newest_or_old", "newest" if version.newest else "older", source, version.sure),
                 Field("version_group", version.group, "program", version.sure)])


def _revision_of(card: Sequence[Field]) -> int | None:
    value = next((f.value for f in card if f.field == "revision" and f.sure >= GUESS), "")
    return int(value[1:]) if value[1:].isdigit() else None


def _project_list(settings: Settings, database: str, file: Path | None, con: psycopg.Connection) -> list[Project]:
    """A new list is checked and kept; without one the list kept last time is used."""
    if file is not None:
        data = json.loads(file.read_text(encoding="utf-8-sig"))
        read_projects(data)
        with login(settings, database, "loader", autocommit=True) as loader:
            loader.execute("SELECT app_projects_load(%s)", (Jsonb(data["projects"]),))
    kept = [row[0] for row in con.execute("SELECT data FROM app_projects_kept()").fetchall()]
    return read_projects({"version": 1, "projects": kept})


def build(settings: Settings, database: str, projects_file: Path | None = None, left: Path | None = None, tell: Callable[[str], None] = print) -> Counter:
    counts: Counter = Counter()
    with login(settings, database, "worker", autocommit=True) as con:
        projects = _project_list(settings, database, projects_file, con)
        by_ref = {p.ref: p for p in projects}
        held = read_all(con)
        tell(f"{len(held)} files read")
        answers = dict(con.execute("SELECT folder, answer FROM decision_answers()").fetchall())
        voted = vote((_seen(item, one) for item, one in held.items()), projects, answers)
        by_hash, by_folder = _ai_answers(con)
        with_ai(held, by_hash, by_folder)
        versions = newest_of(Saving(item, one.server, one.facts.folders, one.facts.name, one.facts.kind, one.facts.dated, _revision_of(one.card))
                             for item, one in held.items())
        counts["decisions open"] = con.execute("SELECT decisions_write(%s)", (Jsonb([asdict(d) for d in voted.decisions]),)).fetchone()[0]
        counts["files put back into the search copy for versions"] = con.execute("SELECT versions_write(%s)", (Jsonb(
            [{"item": item, "group": v.group, "newest": v.newest, "rank": v.rank, "why": v.why, "sure": v.sure} for item, v in versions.items()]),)).fetchone()[0]
        for n, (item, one) in enumerate(held.items(), 1):
            ties, version = voted.ties.get(item, []), versions.get(item)
            one.card = _with_version(_with_project(one.card, ties, by_ref), version)
            facts = "; ".join(by_ref[tie.ref].name for tie in ties if tie.sure >= GUESS)
            line = line_of(one.card, project=facts, newest=version.newest if version and version.sure >= GUESS else None)
            con.execute("SELECT office_tie(%s, %s)", (item, Jsonb([{"ref": t.ref, "source": t.source, "sure": t.sure} for t in ties])))
            fields = [{"name": f.field, "value": f.value, "source": f.source, "sure": f.sure, "page": f.page, "quote": f.quote} for f in one.card]
            file_hash = next(f.value for f in one.card if f.field == "fingerprint")
            counts["lines changed"] += con.execute("SELECT card_write(%s, %s, %s, %s)", (item, file_hash, line, Jsonb(fields))).fetchone()[0]
            counts["files"] += 1
            counts.update((f.field, "fact" if f.sure >= GUESS else "guess") for f in one.card)
            if n % 5000 == 0:
                tell(f"{n} of {len(held)} cards")
        counts["links between papers"] = con.execute("SELECT links_write(%s)", (Jsonb([asdict(x) for x in links_of(_paper(i, one) for i, one in held.items())]),)).fetchone()[0]
        counts["cards taken away"] = con.execute("SELECT cards_purge()").fetchone()[0]
    counts.update(_left(held, left))
    return counts


def _ai_answers(con: psycopg.Connection) -> tuple[dict[str, list[Field]], dict[str, list[Field]]]:
    by_hash: dict[str, list[Field]] = {}
    by_folder: dict[str, list[Field]] = {}
    for into, source, query in ((by_hash, "ai guess", "SELECT hash, name, value, sure, quote FROM ai_answers()"),
                                (by_folder, "from the folder", "SELECT folder, name, value, sure, quote FROM ai_folders()")):
        for key, name, value, sure, quote in con.execute(query):
            into.setdefault(key, []).append(Field(name, value, source, sure, None, quote))
    return by_hash, by_folder


def _paper(item: int, one: Held) -> Paper:
    said = {f.field: f.value for f in one.card}
    return Paper(item, "\n".join(body for _, body in one.facts.pages), said.get("date_on_paper"), said.get("doc_type"))


def _left(held: dict[int, Held], file: Path | None) -> Counter:
    """What a model would have to find. Nothing is started; the list only says where to look."""
    counts: Counter = Counter()
    rows = []
    for item, one in held.items():
        there = {f.field for f in one.card if f.sure >= GUESS}
        missing = [name for name, kinds in FOR_AI.items() if name not in there and (kinds is None or one.facts.kind in kinds)]
        counts.update(("left for a model", name) for name in missing)
        rows.append(json.dumps({"item": item, "kind": one.facts.kind, "missing": missing, "has_words": one.real}))
    if file is not None:
        with os.fdopen(os.open(file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf8") as handle:
            handle.writelines(f"{row}\n" for row in rows)
    return counts


def table_of(counts: Counter) -> str:
    total = counts["files"] or 1
    fields = sorted({key[0] for key in counts if isinstance(key, tuple) and key[0] != "left for a model"})
    out = [f"{key}: {value}" for key, value in counts.items() if isinstance(key, str)]
    out += [f"field {name}: fact {counts[name, 'fact']} ({counts[name, 'fact'] / total:.1%}), guess {counts[name, 'guess']}" for name in fields]
    out += [f"left for a model, {name}: {counts['left for a model', name]}" for name in FOR_AI]
    return "\n".join(out)


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cards", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--projects", type=Path, help="the project list of the app")
    parser.add_argument("--left", type=Path, help="where to write what is left for a model")
    args = parser.parse_args(words)
    if kind_of(args.database) != "firm":
        print("NOTHING DONE: cards are only for a firm's own database")
        return 2
    try:
        counts = build(Settings.from_env(), args.database, args.projects, args.left, lambda line: print(line, flush=True))
    except (ValueError, OSError) as problem:
        print(f"NOTHING DONE: {type(problem).__name__}: {problem}")
        return 2
    print(table_of(counts))
    return 0


if __name__ == "__main__":
    sys.exit(main())

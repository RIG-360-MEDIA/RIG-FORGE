"""New papers by themselves: what the collectors added since the last time is read, gets a card and goes into the search copy.

    python -m forge_memory.read.newer forge_law --most 60 --minutes 180

The collectors keep two lists: every paper with a note, and per state which rulebook is the newest, what changed it and what it replaced.
A paper of the second list gets its card from there. Any other paper is sorted by our own model; when that is off, the paper waits without a card,
and a paper without a card is never given as law. Everything is done by a machine, so every card says so. Safe to stop and start again."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

from ..config import Settings
from ..db import login
from . import noted

Row = dict[str, Any]
SHORT, CARD = 8, 10  # letters of a fingerprint in the collectors' lists, and in ours
LAW = ("final", "both final and draft parts")
# Subjects of the collectors that name no town. For the others the subject is the town.
AREAS = {"towns": "municipal areas", "villages": "village areas", "industrial areas": "industrial areas"}
DAY = re.compile(r"\b\d{4}-\d\d-\d\d\b")
OLDER = re.compile(r"^OLDER TEXT: the newer one is (?P<by>.+?)(?:\s*\([0-9a-f]{8}\))?\.\s")
FULL = re.compile(r"consolidated|as amended|amended (?:up ?)?to|updated|up to date|incorporat", re.I)
NOTICE = re.compile(r"commencement|clarif|circular|extension|delegat|applied to|office order|corrigend|\bSOP\b|direction", re.I)
OPEN = re.compile(r"\bmay\b|unconfirmed|not confirmed|so far as|if still|not yet|supersed|in force|draft|private|revived|check", re.I)


def _day(text: str | None) -> str:
    return text if text and DAY.fullmatch(text) else ""


def _place(topic: str) -> str:
    """The list names a town with a capital letter; every other word is a subject, and new subjects come without a warning."""
    return AREAS.get(topic, topic if topic[:1].isupper() else "")


def _role(name: str, role: str) -> str:
    if role == "change" and NOTICE.search(name):
        return "notice"
    return "consolidated" if role == "main" and FULL.search(name) else role


def _row(label: Mapping[str, Any], law: str, place: str, role: str, dated: str, sure: bool, number: str = "", why: str = "") -> Row:
    note = label.get("note") or ""
    older = OLDER.match(note)
    days = DAY.findall(note[older.end():] if older else note)
    full = role == "consolidated"
    return {"id": label["sha256"][:CARD], "law": law, "place": place, "role": role, "stage": "final", "dated": _day(dated) or ("" if full or not days else days[0]),
            "number": number or "", "replaces": [], "replaced_by": older["by"] if older else "", "same_as": [], "topic": "", "also_holds": [], "sure": sure, "why": why,
            "state": label["state"], "note": note, "text_upto": max(days) if full and days else None}


def rows_from_rules(labels: Mapping[str, Mapping[str, Any]], rules: Mapping[str, Any], cards: Mapping[str, Row]) -> tuple[dict[str, Row], dict[str, list[str]]]:
    """Cards for papers of the list of current rules that have none yet, and what a reader must be told. A law keeps the name and the place it has here."""
    new: dict[str, Row] = {}
    told: dict[str, list[str]] = defaultdict(list)

    def add(paper: str, law: str, place: str, role: str, dated: str, sure: bool, number: str = "", why: str = "") -> None:
        label = labels.get(paper)
        if label is None or paper in cards or label["status"] not in LAW:
            return
        if paper in new:
            if law != new[paper]["law"] and law not in new[paper]["also_holds"]:
                new[paper]["also_holds"].append(law)
            return
        new[paper] = _row(label, law, place, _role(f"{why or law} {(label.get('note') or '').split(';')[0] if role == 'main' else ''}", role), dated, sure, number, why)

    for state in rules.values():
        for rule in state["current"]:
            ours = next((cards[i] for i in rule["ids"] if i in cards), None)
            law, place = (ours["law"], ours["place"]) if ours else (rule["name"], _place(rule["topic"]))
            sure = rule.get("sure") == "yes"  # a rule added by hand may say nothing: then it is not sure
            for paper in rule["ids"]:
                add(paper, law, place, "main", rule["date"], sure, rule["number"])
                if paper in new and (OPEN.search(rule["covers"]) or (not ours and rule["topic"] == "other")):
                    told[paper].append(f"About this rule: {rule['covers']}.")
            for change in rule["changes"]:
                add(change["id"], law, place, "change", change["date"], sure, why=change["name"])
    return new, dict(told)


def overtaken(rules: Mapping[str, Any], cards: Mapping[str, Row], held: Iterable[str]) -> list[Row]:
    """Cards that must now say that a newer text took their place. Only when that newer text is here: hiding the only text we have helps nobody."""
    here, out = set(held), []
    for state in rules.values():
        for gone in state["replaced"]:
            card = cards.get(gone["id"])
            if card and not card["replaced_by"] and gone["by_id"] in here:
                out.append({**card, "replaced_by": gone["replaced_by"]})
    return out


def to_read(labels: Iterable[Mapping[str, Any]], rules: Mapping[str, Any], held: Iterable[str], sizes: Mapping[str, int], most: int) -> list[Mapping[str, Any]]:
    """Issued papers that are not read yet: first those of the current rules, then the small ones. What only a program guessed waits for a better look."""
    here = set(held)
    named = {i for state in rules.values() for rule in state["current"] for i in (*rule["ids"], *(c["id"] for c in rule["changes"]))}
    new = [x for x in labels if x["status"] in LAW and x["labelled_by"].startswith("AI") and x["sha256"][:SHORT] not in here and x["sha256"] in sizes]
    return sorted(new, key=lambda x: (x["sha256"][:SHORT] not in named, sizes[x["sha256"]]))[:most]


def _lines(file: Path) -> list[Row]:
    return [json.loads(line) for line in file.read_text("utf-8").splitlines()] if file.exists() else []


def _keep(file: Path, rows: Iterable[Row]) -> None:
    fresh = file.with_suffix(".new")
    fresh.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), "utf-8")
    fresh.replace(file)


def _held(settings: Settings, database: str) -> set[str]:
    with login(settings, database, "worker", autocommit=True) as con:
        return {h[:SHORT] for (h,) in con.execute("SELECT DISTINCT hash FROM reading WHERE live")}


def _without_card(settings: Settings, database: str, papers: Sequence[str]) -> list[str]:
    with login(settings, database, "worker", autocommit=True) as con:
        return [h for (h,) in con.execute("SELECT DISTINCT r.hash FROM reading r WHERE r.live AND left(r.hash, 8) = ANY(%s) "
                                          "AND NOT EXISTS (SELECT 1 FROM paper_part p WHERE p.hash = r.hash)", (list(papers),))]


def _run(*words: str) -> int:
    """A step of its own: when it falls over, the ones before it are saved."""
    return subprocess.run([sys.executable, "-m", *words], check=False).returncode


def _after_cards(database: str, work: Path) -> list[str]:
    """What hangs on the cards: links from piece to piece, places left out, what happened later, open points. Before the search copy. Returns the steps that fell over."""
    events, points = work / "events.jsonl", work / "open-points.jsonl"
    steps = {"links": ("forge_memory.read.links", database), "printed again": ("forge_memory.read.again", database), "left out": ("forge_memory.read.left_out", database),
             "events": ("forge_memory.read.events", database, *([str(events)] if events.exists() else []), "--by", "list in the work folder, made by AI"),
             **({"open points": ("forge_memory.read.open_points", database, str(points), "--by", "list in the work folder, made by AI")} if points.exists() else {})}
    return [name for name, words in steps.items() if _run(*words)]


def _sorted_by_model(settings: Settings, database: str, papers: Mapping[str, str]) -> int:
    """papers: fingerprint to state."""
    from .ask import OwnModel
    from .sorter import recipe_of, sort_all, store

    done, model = 0, OwnModel.from_env()
    by_state: dict[str, list[str]] = defaultdict(list)
    for paper, state in papers.items():
        by_state[state].append(paper)
    for state, some in by_state.items():
        found = sort_all(settings, database, state, model, Path(os.environ["FORGE_WORK_DIR"]) / "cards" / state, 1, some)
        done += store(settings, database, noted.state_name(state), found, recipe_of(model))
    return done


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("--most", type=int, default=60, help="papers in one run")
    parser.add_argument("--minutes", type=int, default=180, help="reading stops after this; the rest waits for the next run")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--build", default="p1", help="the search copy that gets the new papers")
    parser.add_argument("--only-look", action="store_true", help="say what would be done, and do nothing")
    args = parser.parse_args()
    settings, vault, work = Settings.from_env(), Path(os.environ["FORGE_PAPERS_DIR"]), Path(os.environ["FORGE_WORK_DIR"])
    from .vault import files_of

    labels = {row["sha256"][:SHORT]: row for row in _lines(vault / "labels.jsonl")}
    if not labels:
        print("BAD: the collectors' list is empty or missing")
        return 1
    rules = json.loads((vault / "current-rules.json").read_text("utf-8"))["states"] if (vault / "current-rules.json").exists() else {}
    listed = work / "cards.jsonl"
    cards = {row["id"][:SHORT]: row for row in _lines(listed)}
    sizes = {print_: file.stat().st_size for print_, file in files_of([vault]).items() if print_[:SHORT] in labels}
    new = to_read(labels.values(), rules, _held(settings, args.database), sizes, args.most)
    print(f"{len(new)} new papers to read, {len(cards)} cards kept", flush=True)
    if args.only_look:
        return 0
    if new:
        end = time.monotonic() + args.minutes * 60
        states = sorted({row["state"] for row in new})
        reading = subprocess.Popen([sys.executable, "-m", "forge_memory.read.run", args.database, *states, "--as-listed", "--workers", str(args.workers),
                                    "--threads", "2", "--only", *(row["sha256"] for row in new)])
        try:
            reading.wait(timeout=max(60, end - time.monotonic()))
        except subprocess.TimeoutExpired:
            reading.terminate()
            reading.wait()
            print("time is up for reading; the rest waits for the next run", flush=True)
    held = _held(settings, args.database)
    fresh, told = rows_from_rules({k: v for k, v in labels.items() if k in held}, rules, cards)
    changed = [*fresh.values(), *overtaken(rules, {**cards, **fresh}, held)]
    for row in new:
        if row["sha256"][:SHORT] in held:
            _run("forge_memory.read.filled", args.database, "--workers", "1", "--paper", row["sha256"][:CARD])
    kept = {**cards, **{row["id"][:SHORT]: row for row in changed}}
    done = 0
    for state in sorted({row["state"] for row in changed}):
        before, some = [[row for row in all_.values() if row["state"] == state] for all_ in (cards, kept)]
        # A new edition also makes an older one old, so all cards of the state are looked at together.
        ids = {row["id"] for row in changed} | (set(noted.older_editions(some)) - set(noted.older_editions(before)))
        done += noted.load(settings, args.database, [row for row in some if row["id"] in ids], "a program, from the list of current rules",
                           {labels[k]["sha256"][:CARD]: words for k, words in told.items()}, among=some)[0]
    if changed:
        _keep(listed, kept.values())
    bare = {h: labels[h[:SHORT]]["state"] for h in _without_card(settings, args.database, [row["sha256"][:SHORT] for row in labels.values() if row["status"] in LAW and row["sha256"][:SHORT] not in kept])}
    try:
        sorted_now = _sorted_by_model(settings, args.database, bare) if bare else 0
    except Exception as problem:  # noqa: BLE001 - the model may be off; its papers wait, everything else goes on
        sorted_now = 0
        print(f"BAD: {len(bare)} papers wait for the model: {type(problem).__name__}", flush=True)
    lost = _after_cards(args.database, work) if changed or sorted_now else []
    if lost:
        print(f"BAD: these steps fell over, the ones after them went on: {', '.join(lost)}", flush=True)
    problem = _run("forge_memory.index.run", args.database, args.build) if changed or sorted_now else 0
    print(f"NEWER: {len(new)} read or tried, {done} cards from the lists, {sorted_now} sorted by the model, search copy {'fine' if not problem else 'BAD'}", flush=True)
    return 1 if problem or lost else 0


if __name__ == "__main__":
    raise SystemExit(main())

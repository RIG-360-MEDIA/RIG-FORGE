"""Cards from the list of the collectors. For every paper an AI that read its deciding parts wrote a note, and a second AI made a card from the note
(which law, main text or change, final or draft, from which day). This puts these cards into the library and adds what only the whole list can tell:
which older edition a newer one has replaced, which clauses a change speaks of, and what a reader must be warned about."""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any

from ..config import Settings
from ..db import login
from .cards import Card
from .places import COUNTRY, STATES
from .sorter import page_texts, store

KIND = {"main": "rule", "change": "change", "consolidated": "whole_text_with_changes", "notice": "notice", "other": "other"}
NEEDED = {"id", "law", "place", "role", "stage", "dated", "replaces", "replaced_by", "sure"}
SAID_AS = {"Andaman": "Andaman and Nicobar Islands", "Dadra & Daman": "Dadra and Nagar Haveli and Daman and Diu", "Jammu & Kashmir": "Jammu and Kashmir", "National": COUNTRY}
YEAR = re.compile(r"\b(1[89]\d\d|20\d\d)\b")
# A kind of area is no town: the rule is one of the state, and the reader is told where it counts.
KIND_OF_AREA = re.compile(r"\b(?:areas?|municipalities|corporations|councils|panchayats|estates|colonies|lands?|layouts?|towns|townships|regions|parks)\b", re.I)
ONE_AREA = re.compile(r"(?:Development|Improvement|Metropolitan|Planning|Municipal|Kolkata|Greater|Bengaluru|Master Plan|Region\b)", re.I)
CLAUSE = re.compile(
    r"(?:sub-?\s*)?(?P<what>rules?|regulations?|clauses?|bye-?\s*laws?|para(?:graph)?s?|appendix|annexure|schedule|chapter|sections?|नियम|विनियम|खण्ड|खंड|उपविधि|धारा|कलम)"
    r"\s*(?:no\.?|nos\.?|number|क्रमांक|क्र\.?)?\s*[-–:]?\s*(?P<number>\d{1,3}(?:[.\-]\d{1,3})*(?:\s*\([0-9a-zA-Z]{1,5}\)){0,3}|(?-i:[A-Z]{1,2})(?:-?\d{1,2})?(?![\w]))", re.I)
OF_ACTS = re.compile(r"^(?:section|धारा|कलम)", re.I)
ACT = re.compile(r"\b(?:act|ordinance|adhiniyam|regulation)\b", re.I)


def _day(text: str | None) -> date | None:
    return date.fromisoformat(text) if text else None


def state_name(said: str) -> str:
    name = SAID_AS.get(said, said)
    if name != COUNTRY and name not in STATES:
        raise ValueError(f"no state is called {said}")
    return name


def edition(law: str) -> tuple[str, int]:
    """The name of a law without its year, and the year: two editions of one law differ only in that."""
    years = YEAR.findall(law)
    return re.sub(r"\W+", " ", YEAR.sub(" ", law.lower())).strip(), int(years[-1]) if years else 0


def older_editions(rows: Iterable[Mapping[str, Any]]) -> dict[str, str]:
    """Papers of an older edition for which nobody wrote that it was replaced, with the name of the newest one. Only a sure final paper makes a newer edition."""
    found: dict[tuple[str, str], dict[int, list[Mapping[str, Any]]]] = defaultdict(lambda: defaultdict(list))
    for row in rows:
        name, year = edition(row["law"])
        if year and row["role"] in ("main", "change", "consolidated"):
            found[(row["place"].lower(), name)][year].append(row)
    out = {}
    for years in found.values():
        newest = max((y for y, some in years.items() if any(r["sure"] and r["stage"] == "final" for r in some)), default=0)
        for year, some in years.items():
            if year < newest:
                out |= {row["id"]: years[newest][0]["law"] for row in some if not row["replaced_by"]}
    return out


def clauses_in(texts: Mapping[int, str], law: str) -> tuple[dict[str, Any], ...]:
    """The clauses a changing paper speaks of, page by page. Sections belong to an Act: in a change of rules they only name the power behind it."""
    act = bool(ACT.search(law)) and not re.search(r"\b(?:rules|regulations|bye-?\s?laws|code)\b", law, re.I)
    seen: dict[tuple[str, int], dict[str, Any]] = {}
    for page, text in sorted(texts.items()):
        for hit in CLAUSE.finditer(text):
            if bool(OF_ACTS.match(hit["what"])) != act:
                continue
            number = re.sub(r"\s+", "", hit["number"])
            seen.setdefault((number.lower(), page), {"clause": number, "page": page, "action": "unknown", "words": hit[0][:160]})
    return tuple(seen.values())  # none: the library then takes it that the change may touch any clause


def card_of(row: Mapping[str, Any], texts: Mapping[int, str], *, newer: str = "", warnings: Sequence[str] = ()) -> Card:
    missing = NEEDED - set(row)
    if missing:
        raise ValueError(f"{row.get('id', '?')}: the card leaves out {', '.join(sorted(missing))}")
    place, last = row["place"].strip(), max(texts, default=1)
    kind_of_area = bool(KIND_OF_AREA.search(place)) and not ONE_AREA.search(place)
    notes = [{"kind": "replaced", "words": row["replaced_by"]}] if row["replaced_by"] else [{"kind": "maybe_replaced", "words": newer}] if newer else []
    no_day = row["role"] == "consolidated" and not (row["dated"] or row.get("text_upto"))
    told = [*warnings, *(["This full text does not say up to which day later changes are worked in."] if no_day else []), *([f"This rule is made for: {place}."] if kind_of_area else []),
            *([f"This paper also holds: {'; '.join(row['also_holds'])}."] if row.get("also_holds") else [])]
    title = row["law"] if row["role"] in ("main", "consolidated") else f"{row['law']}: {row['role']}" + (f" of {row['dated']}" if row["dated"] else "")
    return Card(1, last, KIND[row["role"]], row["stage"], title, row["law"], "" if kind_of_area else place, row.get("number") or None,
                _day(row["dated"]), None, _day(row.get("text_upto")),
                ({"field": "note", "page": 1, "words": (row.get("note") or row.get("why") or "sorted from the title")[:400]},),
                tuple({"name": name, "page": 1, "words": f"the note says that it replaces {name}"} for name in row["replaces"]),
                clauses_in(texts, row["law"]) if row["role"] == "change" else (), (), bool(row["sure"]), (),
                tuple([*notes, *({"kind": "warning", "words": words} for words in told)]))


def load(settings: Settings, database: str, rows: Sequence[Mapping[str, Any]], by: str, warnings: Mapping[str, Sequence[str]] | None = None,
         among: Sequence[Mapping[str, Any]] = ()) -> tuple[int, list[str]]:
    """rows: cards of one state. among: all cards of that state, when rows are only some of them. warnings: by paper id. Returns how many papers have a card now, and the ids that are not in the library."""
    state = state_name(rows[0]["state"])
    short, newer = len(rows[0]["id"]), older_editions(among or rows)
    with login(settings, database, "worker", autocommit=True) as con:
        full = {h[:short]: h for (h,) in con.execute("SELECT DISTINCT hash FROM reading WHERE live")}
        texts = {row["id"]: page_texts(con, full[row["id"]]) for row in rows if row["id"] in full}
    found = {full[row["id"]]: [card_of(row, texts[row["id"]], newer=newer.get(row["id"], ""), warnings=(warnings or {}).get(row["id"], ()))]
             for row in rows if row["id"] in full}
    done = store(settings, database, state, found, ("sort", f"notes of the collectors: {by}", "1", "list"))
    return done, [row["id"] for row in rows if row["id"] not in full]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("list", type=Path, help="all cards, one JSON object per line, each with its state")
    parser.add_argument("states", nargs="*", help="only these; empty means all")
    parser.add_argument("--by", required=True, help="who made the cards, for example the AI used")
    parser.add_argument("--warnings", type=Path, help="a JSON object: paper id to a list of warnings")
    args = parser.parse_args()
    by_state: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for line in args.list.read_text("utf-8").splitlines():
        row = json.loads(line)
        by_state[row["state"]].append(row)
    warnings = json.loads(args.warnings.read_text("utf-8")) if args.warnings else {}
    for state in args.states or sorted(by_state):
        done, missing = load(Settings.from_env(), args.database, by_state[state], args.by, warnings)
        print(f"{state}: {done} papers with a card" + (f", {len(missing)} not in the library: {' '.join(missing[:8])}" if missing else ""), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

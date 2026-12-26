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
from .alters import alters
from .cards import Card
from .certain import number_stands
from .days import NOT_SHOWN, settle
from .places import COUNTRY, STATES
from .sorter import page_texts, store
from .town_names import SEVERAL

KIND = {"main": "rule", "change": "change", "consolidated": "whole_text_with_changes", "notice": "notice", "other": "other"}
NEEDED = {"id", "law", "place", "role", "stage", "dated", "replaces", "replaced_by", "sure"}
SAID_AS = {"Andaman": "Andaman and Nicobar Islands", "Dadra & Daman": "Dadra and Nagar Haveli and Daman and Diu", "Jammu & Kashmir": "Jammu and Kashmir", "National": COUNTRY}
YEAR = re.compile(r"\b(1[89]\d\d|20\d\d)\b")
# A kind of area is no town: the rule is one of the state, and the reader is told where it counts.
KIND_OF_AREA = re.compile(r"\b(?:areas?|municipalities|corporations|councils|panchayats|estates|colonies|lands?|layouts?|towns|townships|regions|parks)\b", re.I)
ONE_AREA = re.compile(r"(?:Development|Improvement|Metropolitan|Planning|Municipal|Kolkata|Greater|Bengaluru|Master Plan|Region\b)", re.I)
# Made only of such words, a name means no one place, whatever stands in it: "Development authority areas" are all over the state.
GENERAL = frozenset(("a an and all any certain for in of or other outside over than the to under up with within near development authority authorities improvement trust trusts municipal municipality municipalities "
                     "corporation corporations council councils panchayat panchayats gram village villages abadi rural urban town towns city cities planning planned plan plans master local special "
                     "notified controlled regulated scheduled licensed residential commercial industrial agricultural housing colony colonies area areas zone zones region regions land lands layout layouts "
                     "township townships satellite estate estates park parks hill hills hilly coastal crz island river bank banks lake catchment transit corridor corridors heritage forest state class "
                     "b c d population lakh non listed new bodies without above ten people schemes scheme").split())
# The land around a town that is planned with it: who asks about the town must find these rules, and is told for which area they are made.
AROUND = re.compile(r"^(?!National|State\b)(?P<town>\S.*?)(?<!Corporation)\s+(?:(?:Metropolitan|Urban|Industrial|Airport|Municipal|Master Plan|Extended|Old)\s+)*(?:Development (?:Authority\s+)?|Planning\s+)?(?:Region|Area)$", re.I)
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


def no_one_place(name: str) -> bool:
    """A kind of area, and not the name of a town or a region."""
    if " ".join(name.lower().replace(",", " ").split()) in SEVERAL:
        return True
    words = re.findall(r"[^\W\d_]+", name.lower())
    if words and all(word in GENERAL for word in words):
        return True
    return bool(KIND_OF_AREA.search(name)) and not ONE_AREA.search(name)


def tidy_name(law: str) -> str:
    return re.sub(r"\W+", " ", re.sub(r"(?<=[Bb]ye)-?\s?(?=[Ll]aws)", "", law).lower()).strip()


def looked_over(row: Mapping[str, Any], texts: Mapping[int, str], today: date | None = None) -> tuple[Mapping[str, Any], list[str]]:
    """The card held against the paper itself: a notice that alters text is a change, and the day is the paper's own one. Returns the card and what must be said about it."""
    told = []
    if row["role"] == "notice" and row["stage"] == "final" and not row.get("role_seen") and (words := alters(texts, row["law"])):
        row = {**row, "role": "change"}
        told.append(f"Kept as a change, since it alters the text of the rule: {words[:220]}")
    if row["role"] != "consolidated" and row["dated"] and not row.get("day_seen"):  # day_seen, role_seen: settled by a look at the page itself
        day, words = settle(_day(row["dated"]), texts, today or date.today(), row["law"])
        row = {**row, "dated": day.isoformat() if day else None}
        told += [words] if words else []
    if row.get("number") and not row.get("number_open") and not number_stands(str(row["number"]), texts):
        row = {**row, "number_open": True}
        told.append(f"The number of this paper is not proven: {row['number']} comes from our list and does not stand clearly on its first or last pages.")
    return row, told


def with_copies(before: Sequence[Mapping[str, Any]], seen: Mapping[str, tuple[Mapping[str, Any], list[str]]]) -> dict[str, tuple[Mapping[str, Any], list[str]]]:
    """When the day of one paper was put right, a copy of it that does not show its day clearly gets the same day."""
    def same(row: Mapping[str, Any]) -> tuple[str, ...]:
        return tidy_name(row["law"]), row["place"].lower(), row["role"], str(row["dated"])

    right = {same(row): seen[row["id"]][0]["dated"] for row in before if row["id"] in seen and seen[row["id"]][0]["dated"] != row["dated"]}
    out = dict(seen)
    for row in before:
        if row["id"] in seen and (day := right.get(same(row))) and any(NOT_SHOWN in words for words in seen[row["id"]][1]):
            card, told = seen[row["id"]]
            out[row["id"]] = {**card, "dated": day}, [*(words for words in told if NOT_SHOWN not in words), f"Dated {day} like another copy of this paper."]
    return out


def order_in_doubt(rows: Iterable[Mapping[str, Any]], not_shown: Iterable[str]) -> set[str]:
    """Main texts whose day the paper does not show, while another main text of the same rule is less than a year away: nobody can say which one is the later."""
    unproven, days = set(not_shown), defaultdict(list)
    for row in rows:
        if row["role"] in ("main", "consolidated") and row["stage"] == "final" and row["sure"] and (day := _day(row["dated"])):
            days[tidy_name(row["law"]), row["place"].lower()].append((row["id"], day))
    return {one for some in days.values() for one, day in some if one in unproven and any(0 < abs((day - other).days) <= 366 for _, other in some)}


def in_parts(row: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    """One row for each part of a paper: a change of 2020 that prints the whole rule of 2019 behind it is two papers in one file. "parts" says the pages of each and what is different there.
    The first part keeps the id of the paper, so its warnings stay with it."""
    parts = row.get("parts")
    if not parts:
        return [row]
    whole = {key: value for key, value in row.items() if key != "parts"}
    ends = [0, *(part["pages"][1] for part in parts)]
    if any(part["pages"][0] <= before or part["pages"][0] > part["pages"][1] for before, part in zip(ends, parts)):
        raise ValueError(f"{row['id']}: its parts overlap or run backwards")
    return [{**whole, **part, "id": row["id"] if n == 1 else f"{row['id']}#{n}"} for n, part in enumerate(parts, 1)]


def card_of(row: Mapping[str, Any], texts: Mapping[int, str], *, newer: str = "", warnings: Sequence[str] = ()) -> Card:
    missing = NEEDED - set(row)
    if missing:
        raise ValueError(f"{row.get('id', '?')}: the card leaves out {', '.join(sorted(missing))}")
    row, seen = looked_over(row, texts)
    warnings = [*warnings, *seen]
    place = row["place"].strip()
    first, last = row.get("pages") or (1, max(texts, default=1))
    kind_of_area = no_one_place(place)
    around = None if kind_of_area else AROUND.match(place)
    notes = [{"kind": "replaced", "words": row["replaced_by"]}] if row["replaced_by"] else [{"kind": "maybe_replaced", "words": newer}] if newer else []
    no_day = row["role"] == "consolidated" and not (row["dated"] or row.get("text_upto"))
    told = [*warnings, *(["This full text does not say up to which day later changes are worked in."] if no_day else []),
            *([f"The last change worked into this text is of {row['text_upto'][:4]}; the day is not printed."] if row.get("upto_year_only") else []), *([f"This rule is made for: {place}."] if kind_of_area or around else []),
            *([f"This paper also holds: {'; '.join(row['also_holds'])}."] if row.get("also_holds") else [])]
    title = row["law"] if row["role"] in ("main", "consolidated") else f"{row['law']}: {row['role']}" + (f" of {row['dated']}" if row["dated"] else "")
    return Card(first, last, KIND[row["role"]], row["stage"], title, row["law"], "" if kind_of_area else around["town"] if around else place, row.get("number") or None,
                _day(row["dated"]), None, _day(row.get("text_upto")),
                ({"field": "note", "page": first, "words": (row.get("note") or row.get("why") or "sorted from the title")[:400]},
                 *([{"field": "number not proven", "page": first, "words": str(row["number"])[:100]}] if row.get("number_open") else []),
                 *([{"field": "year only", "page": first, "words": row["text_upto"][:4]}] if row.get("upto_year_only") else [])),
                tuple({"name": name, "page": first, "words": f"the note says that it replaces {name}"} for name in row["replaces"]),
                clauses_in(texts, row["law"]) if row["role"] == "change" else (), (), bool(row["sure"]), (),
                tuple([*notes, *({"kind": "warning", "words": words} for words in told)]))


def _pages(texts: Mapping[int, str], pages: Sequence[int] | None) -> dict[int, str]:
    return {page: text for page, text in texts.items() if not pages or pages[0] <= page <= pages[1]}


def load(settings: Settings, database: str, rows: Sequence[Mapping[str, Any]], by: str, warnings: Mapping[str, Sequence[str]] | None = None,
         among: Sequence[Mapping[str, Any]] = ()) -> tuple[int, list[str]]:
    """rows: cards of one state. among: all cards of that state, when rows are only some of them. warnings: by paper id. Returns how many papers have a card now, and the ids that are not in the library."""
    state, short = state_name(rows[0]["state"]), len(rows[0]["id"])
    rows, among = [part for row in rows for part in in_parts(row)], [part for row in among for part in in_parts(row)]
    newer = older_editions(among or rows)
    with login(settings, database, "worker", autocommit=True) as con:
        papers = {h[:short]: h for (h,) in con.execute("SELECT DISTINCT hash FROM reading WHERE live")}
        full = {row["id"]: papers[row["id"][:short]] for row in rows if row["id"][:short] in papers}
        texts = {row["id"]: _pages(page_texts(con, full[row["id"]]), row.get("pages")) for row in rows if row["id"] in full}
    seen = with_copies(rows, {row["id"]: looked_over(row, texts[row["id"]]) for row in rows if row["id"] in full})
    doubt = order_in_doubt([seen[row["id"]][0] if row["id"] in seen else row for row in among or rows], [i for i, (_, told) in seen.items() if any(NOT_SHOWN in words for words in told)])
    found: dict[str, list[Card]] = defaultdict(list)
    for row in rows:
        if row["id"] in full:
            settled, told = seen[row["id"]]
            found[full[row["id"]]].append(card_of({**settled, "sure": row["sure"] and row["id"] not in doubt, "day_seen": True}, texts[row["id"]], newer=newer.get(row["id"], ""),
                                                  warnings=[*(warnings or {}).get(row["id"], ()), *told]))
    done = store(settings, database, state, found, ("sort", f"notes of the collectors: {by}", "1", "list"), names_are_clean=True)
    return done, [row["id"] for row in rows if row["id"] not in full]


def _by_state(path: Path) -> dict[str, list[dict[str, Any]]]:
    found: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for line in path.read_text("utf-8").splitlines():
        row = json.loads(line)
        found[row["state"]].append(row)
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("list", type=Path, help="all cards, one JSON object per line, each with its state")
    parser.add_argument("states", nargs="*", help="only these; empty means all")
    parser.add_argument("--by", required=True, help="who made the cards, for example the AI used")
    parser.add_argument("--warnings", type=Path, help="a JSON object: paper id to a list of warnings")
    parser.add_argument("--among", type=Path, help="all cards of the library, when the list holds only some of them: a newer edition may be among the others")
    args = parser.parse_args()
    by_state, others = _by_state(args.list), _by_state(args.among) if args.among else {}
    warnings = json.loads(args.warnings.read_text("utf-8")) if args.warnings else {}
    for state in args.states or sorted(by_state):
        done, missing = load(Settings.from_env(), args.database, by_state[state], args.by, warnings, others.get(state, ()))
        print(f"{state}: {done} papers with a card" + (f", {len(missing)} not in the library: {' '.join(missing[:8])}" if missing else ""), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

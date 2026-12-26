"""Settle the place of instructions that code alone could not place for certain. A reading model proposes, words on the pages decide.

    python -m forge_memory.read.settle_ties ask forge_law questions.jsonl [--only ab12 ...] [--sample 60] [--sure all|only|no]
    (a model answers the first order of each question into answers.jsonl: one line each, {"id", "cond", "said": {...}})
    python -m forge_memory.read.settle_ties second forge_law questions.jsonl answers.jsonl ids.txt
    (and the second order of those that can still settle something)
    python -m forge_memory.read.settle_ties judge forge_law questions.jsonl answers.jsonl settled.jsonl
    python -m forge_memory.read.settle_ties keep forge_law settled.jsonl --by "own model, words checked by code"
    python -m forge_memory.read.settle_ties undo forge_law --by "own model, words checked by code"

A place counts only when the same passage was chosen twice, both quotes stand on their pages, and the number agrees or the quoted old words stand there.
A certain tie that is chosen away twice loses its certainty and stays as a tie. What was settled is kept beside the paper (tie_read) by the words of the
instruction; read.links puts it on the ties each time it runs, so a new reading of the paper does not lose it."""

from __future__ import annotations

import argparse
import json
import random
import re
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .labels import Label
from .law_words import FIGURES, named_without_a_year, names_law
from .letters import whole_words
from .links import EMPTY, LONG_PROOF, SHORT_PROOF, Card, Library, _bare, _of_main, _put_in, _tie, read_library
from .settle_ask import ASKED, FORM, SYSTEM, Words, inner_marks, name_of, question
from .ties import Tie

YEAR = re.compile(r"(?<!\d)(?:19|20)\d\d(?!\d)")
NAMED_WITHIN = 6000  # letters from the start of a changing paper in which it says what it changes
SAME_LAW = 0.5  # so many words of the rule's name as the paper gives it must be in the name we know
Verdict = tuple[str, str]  # (how, why)


def _plain(text: str) -> str:
    """Only letters and figures; the reader's mark for a doubtful figure is no word of the page."""
    return _bare(text.replace("(unclear)", "").translate(FIGURES))


def chosen(asked: Mapping[str, Any], answers: Mapping[str, Mapping[str, Any]]) -> int | None:
    """The passage that both rounds chose: its place in the list, -1 for "none" twice, None when they differ or one is missing."""
    picks = [_pick(asked, answers, cond) for cond in ASKED]
    return picks[0] if picks[0] == picks[1] else None


def _pick(asked: Mapping[str, Any], answers: Mapping[str, Mapping[str, Any]], cond: str) -> int | None:
    said = str(answers.get(cond, {}).get("answer", "")).strip().strip(".()\"'").upper()
    order = asked["orders"][cond]
    if said == "NONE":
        return -1
    return order[ord(said) - 65] if len(said) == 1 and 0 <= ord(said) - 65 < len(order) else None


def second_needed(asked: Mapping[str, Any], first: Mapping[str, Any], tie: Tie, card: Card, lib: Library) -> bool:
    """Only when the first answer could settle something. One that proves nothing, or agrees with a certain tie, needs no second question."""
    pick = _pick(asked, {ASKED[0]: first}, ASKED[0])
    was = _tie(tie, card, lib)
    if pick is None or pick == -1:
        return pick == -1 and was["certain"]
    spot = asked["passages"][pick]
    if was["certain"]:
        return not _agrees(asked, pick, tie, was, lib)
    return bool(verdict(tie, card, _law(spot, lib), spot["pieces"], [first], lib)[0])


def _law(spot: Mapping[str, Any], lib: Library) -> Card:
    return next(c for c in lib.cards[spot["paper"]] if c.first == spot["first"])


def _agrees(asked: Mapping[str, Any], pick: int, tie: Tie, was: Mapping[str, Any], lib: Library) -> bool:
    """The place code had, the passage beside it, or an earlier change that wrote the same number anew: that is the later text of the same place."""
    spot = asked["passages"][pick]
    law = _law(spot, lib)
    if _all_pieces(spot) & set(was["to"]) or any(at.hash == law.hash and abs(at.page - spot["page"]) <= 1 for at in _named(lib, was["to"])):
        return True
    top = Label(tie.label.kind, tie.label.number.split(".")[0])
    written = {one.piece for one in lib.ties(law) if (one.label.kind, one.label.number.split(".")[0]) == (top.kind, top.number)} | {i for place in lib.there(law.hash, law).at.get(top, ()) for i in place.pieces}
    return law.role == "change" and bool(written & set(spot["pieces"]))


def _all_pieces(spot: Mapping[str, Any]) -> set[int]:
    return {i for one in (spot, *spot.get("twins", ())) for i in (*one["pieces"], *one.get("whole", ()))}


def _text(lib: Library, law: Card, pieces: Iterable[int]) -> str:
    wanted = set(pieces)
    return "\n".join(f"{p.heading}\n{p.body}" for p in lib.pieces.get(law.hash, ()) if p.id in wanted)


def _by_its_own_words(card: Card, law: Card, lib: Library) -> str:
    """ "paper": the changing paper cites the number or the day of this rule, or writes its name with this year and no other edition's.
    "card": it writes the name, its figures of the year can not be read, and the card of the paper names this edition."""
    others = {one.edition for some in lib.cards.values() for one in some if one.family == law.family and one.place == law.place and one.edition} - {law.edition}
    start = lib.text(card)[:NAMED_WITHIN]
    if lib.cites(card, law) or names_law(start, law.family, law.edition, others):
        return "paper"
    wrong = any(names_law(start, law.family, other, {law.edition}) for other in others)
    return "card" if law.edition and card.edition == law.edition and not wrong and named_without_a_year(start, law.family) else ""


def _named_well(said: str, card: Card, law: Card, lib: Library) -> str:
    """The rule as the paper itself names it must be this rule, in this edition."""
    read = set(YEAR.findall(said.translate(FIGURES)))
    years = {year for year in read if not card.day or int(year) <= card.day.year}  # "rules of 2072" in a paper of 2017 is a misread figure
    own_name = card.day and str(card.day.year) in years and law.edition and law.edition not in years  # "the ... (Amendment) Rules, 2025" is the paper's own name
    if not said.strip() or _plain(said) not in _plain(lib.text(card)) or read and not years or own_name:  # nothing usable quoted: the paper's own words must do
        return _by_its_own_words(card, law, lib)
    if law.edition and years and law.edition not in years:
        return ""
    words = {w for w in whole_words(said, 4) if w not in EMPTY and w.isascii()}
    known = set(whole_words(law.family, 3))
    return "paper" if not words or sum(w in known for w in words) >= SAME_LAW * len(words) else _by_its_own_words(card, law, lib)


def _doubtful(tie: Tie) -> bool:
    top = re.escape(tie.label.number.split(".")[0])
    said, number = tie.said.translate(FIGURES), re.escape(tie.label.number)
    lettered = not tie.label.number[-1:].isalpha() and re.search(rf"(?<![\d.]){number}\s?(?:\(unclear\))?\s?-?[A-Z](?![\w.])", said)  # "regulation 3.5 (unclear)A" is not 3.5
    return bool(lettered or re.search(rf"(?<!\d){top}\s*\(unclear\)", said, re.I))


def _known(tie: Tie, law: Card, lib: Library) -> bool:
    there = lib.there(law.hash, law).at
    return bool(there.get(tie.label) or there.get(Label(tie.label.kind, tie.label.number.split(".")[0])))


def _opens_with(tie: Tie, old: str) -> bool:
    """The words quoted from the passage are the number and the title of the clause: "17. Duties and responsibilities"."""
    top = tie.label.number.split(".")[0]
    full = re.escape(re.search(r"\d.*", tie.label.number)[0]) if re.search(r"\d", tie.label.number) else ""
    return tie.label.kind == "clause" and bool(full) and bool(re.match(rf"\W{{0,3}}(?:{full}|{re.escape(top)})\s?[.)\]:\-–]{{1,3}}\s*[^\W\d_]{{4}}", old.translate(FIGURES), re.I))


def _by_number(tie: Tie, law: Card, pieces: Sequence[int], lib: Library) -> int:
    """How many places of the rule have this number, when the passage is one of them; 0 when it is none of them."""
    there = lib.there(law.hash, law)
    top = Label(tie.label.kind, tie.label.number.split(".")[0])
    places = [place for place in _of_main(tie, there)] or [place for place in there.at.get(top, ()) if not place.inside]
    return len(places) if any(set(place.pieces) & set(pieces) for place in places) else 0


def _in_brackets(said: str) -> set[str]:
    return {re.sub(r"\s", "", one) for one in inner_marks(said.translate(FIGURES).replace("(unclear)", ""))}


def _wrote_anew(all_ties: Sequence[Tie], one: Tie, tie: Tie) -> bool:
    """The earlier change wrote the clause anew as a whole. One that altered some words of it, put something behind it, or is the same change in a draft or a copy is not its text."""
    before = all_ties[:all_ties.index(one) + 1]
    lead = next((other for other in reversed(before) if other.action != "new_text" and other.label == one.label), None)
    return bool(lead) and lead.action == "replace" and not lead.old and _plain(lead.said) != _plain(tie.said)


def _in_change(tie: Tie, law: Card, pieces: Sequence[int], named: str, held: bool, lib: Library) -> Verdict:
    """An earlier change is the place when it wrote these old words, or the very same clause down to its inner number."""
    of_rule = [one for one in lib.ties(law) if one.label.kind == tie.label.kind and one.label.number.split(".")[0] == tie.label.number.split(".")[0] and one.piece in pieces]
    put_in = set(_put_in(tie, law, lib)) & set(pieces)
    if held and (of_rule or put_in):
        return "read|words", ""
    anew = [one for one in of_rule if one.label == tie.label and _wrote_anew(lib.ties(law), one, tie)]
    if put_in or any(_in_brackets(named) <= _in_brackets(one.said) and (_in_brackets(named) or not _in_brackets(one.said)) for one in anew):
        return "read|number", ""
    return "", "an earlier change, and nothing proves that it holds the words that count"


def verdict(tie: Tie, card: Card, law: Card, pieces: Sequence[int], rounds: Sequence[Mapping[str, Any]], lib: Library) -> Verdict:
    """Do the words on the pages prove this place? how = "read|words" or "read|number", or "" with the reason."""
    own = next(p for p in lib.pieces[card.hash] if p.id == tie.piece)
    there, here = _plain(_text(lib, law, pieces)), _plain(f"{own.heading}\n{own.body}")
    for one in rounds:
        named, old = _plain(str(one.get("place_words", ""))), _plain(str(one.get("old_words", "")))
        if not named or named not in here:
            return "", "the words that name the place do not stand in the instruction"
        if not old or old not in there:
            return "", "the quoted words do not stand in the passage"
        if not _named_well(str(one.get("rule_named", "")), card, law, lib):
            return "", "the paper names another rule or edition"
    quoted = [bare for one in tie.old if len(bare := _plain(one)) >= SHORT_PROOF]
    held = [one for one in quoted if one in there]
    if quoted and not held:
        return "", "the quoted old words do not stand there"
    if law.role == "change":
        return _in_change(tie, law, pieces, str(rounds[0]["place_words"]), bool(held), lib)
    count = _by_number(tie, law, pieces, lib) or not _known(tie, law, lib) and all(_opens_with(tie, str(one["old_words"])) for one in rounds)  # the reader lost the number as a mark, the text still has it
    holding = {p.id for p in lib.holding(law, tie.old)} if held else set()
    if held and (count or any(len(one) >= LONG_PROOF for one in held) and len(holding) == 1):
        return "read|words", ""
    if count == 1 and not tie.vague:
        if any(word in _tie(tie, card, lib)["how"] for word in ("starts again", "other part")):
            return "", "only its number speaks for it, and the numbers start again in this rule"
        return ("", "only its number speaks for it, and that is not clearly printed") if _doubtful(tie) else ("read|number", "")
    return "", "several places have this number" if count else "the number does not stand there"


def judge(asked: Mapping[str, Any], answers: Mapping[str, Mapping[str, Any]], tie: Tie, card: Card, lib: Library) -> dict[str, Any]:
    """One line for the file of settled instructions."""
    was = _tie(tie, card, lib)
    line = {"id": asked["id"], "paper": card.hash, "first": card.first, "kind": tie.label.kind, "number": tie.label.number, "said": tie.said,
            "was": {"certain": was["certain"], "how": was["how"], "to": [{"paper": p.hash, "page": p.page} for p in _named(lib, was["to"])]}}
    pick = chosen(asked, answers)
    if ASKED[1] not in answers and answers.get(ASKED[0]):
        needed = second_needed(asked, answers[ASKED[0]], tie, card, lib)
        return {**line, "how": "", "why": "the second answer is missing" if needed else "the first answer agrees" if was["certain"] else "the first answer proves nothing"}
    if pick is None:
        return {**line, "how": "", "why": "two answers"}
    if pick == -1:
        return {**line, "how": "read|doubted" if was["certain"] else "", "why": "twice no passage"}
    spot = asked["passages"][pick]
    law = _law(spot, lib)
    how, why = verdict(tie, card, law, spot["pieces"], [answers[cond] for cond in ASKED], lib)
    if was["certain"] and not _agrees(asked, pick, tie, was, lib):
        how, why = ("read|doubted", "twice another place") if not how else (how, why)
    elif was["certain"] and not how:
        return {**line, "how": "", "why": f"stays certain; the answer was not proven: {why}"}
    if how in ("", "read|doubted"):
        return {**line, "how": how, "why": why}
    said = answers[ASKED[0]]
    return {**line, "how": how, "edition": _named_well(str(said.get("rule_named", "")), card, law, lib), "why": str(said.get("why", ""))[:200], "action": tie.action, "old": str(said["old_words"])[:300], "new": str(said.get("new_words", ""))[:300],
            "to": _kept(spot), "twins": [_kept(one) for one in spot.get("twins", ())]}


def _kept(spot: Mapping[str, Any]) -> dict[str, Any]:
    return {**{key: spot[key] for key in ("paper", "first", "page", "opens")}, "pieces": len(spot["pieces"])}


def places_now(line: Mapping[str, Any], lib: Library) -> list[int]:
    """The settled place in the reading of today, with the same place in the other printings of that edition."""
    to = found_again(line["to"], line["old"], lib)
    return [*to, *(i for twin in line.get("twins", ()) for i in found_again(twin, twin["opens"][:40], lib))] if to else []


class _At:
    def __init__(self, paper: str, page: int) -> None:
        self.hash, self.page = paper, page


def _named(lib: Library, pieces: Iterable[int]) -> list[_At]:
    wanted = set(pieces)
    return [_At(paper, p.page) for paper, some in lib.pieces.items() for p in some if p.id in wanted] if wanted else []


def found_again(spot: Mapping[str, Any], old: str, lib: Library) -> list[int]:
    """The settled passage in the reading of today: on its page or beside it, by the quoted words."""
    quote = _plain(old)
    near = [p for p in lib.pieces.get(spot["paper"], ()) if p.kind != "page" and abs(p.page - spot["page"]) <= 1]
    hits = [p for p in near if quote and quote in _plain(f"{p.heading}\n{p.body}")]
    hits.sort(key=lambda p: (_plain(p.body)[:40] not in spot["opens"] and spot["opens"][:40] not in _plain(f"{p.heading}{p.body}"), abs(p.page - spot["page"]), p.seq))
    if not hits:
        return []
    first = hits[0]
    return [first.id, *(p.id for p in near if p.key and p.key == first.key and first.seq < p.seq < first.seq + spot.get("pieces", 1))]


def put_on(ties: list[dict[str, Any]], names: Mapping[int, str], kept: Mapping[str, Mapping[str, Any]], lib: Library) -> list[dict[str, Any]]:
    """The settled places on the ties that code made just now. names: place in the list -> name of the instruction. New words behind an instruction go with it."""
    out: list[dict[str, Any]] = []
    for n, tie in enumerate(ties):
        one = kept.get(names.get(n, ""))
        if not one or not one["how"]:
            out.append(tie)
        elif one["how"] == "read|doubted":
            out.append({**tie, "certain": False, "how": one["how"]})
        elif to := places_now(one, lib):
            out.append({**tie, "to": to, "certain": True, "how": one["how"]})
        else:
            out.append(tie)
    led: dict[tuple[str, str], dict[str, Any]] = {}
    for n, tie in enumerate(out):
        key = (tie["kind"], tie["number"])
        if tie["action"] != "new_text":
            led[key] = tie
        elif (lead := led.get(key)) and lead["how"].startswith("read|"):
            out[n] = {**tie, "to": lead["to"], "certain": lead["certain"], "how": lead["how"]}
    return out


def _instructions(lib: Library, only: Sequence[str]) -> Iterable[tuple[Card, Tie]]:
    for paper in sorted(lib.cards):
        if only and not paper.startswith(tuple(only)):
            continue
        for card in lib.cards[paper]:
            if card.role == "change":
                yield from ((card, tie) for tie in lib.ties(card) if tie.action != "new_text")


def _titles(con: psycopg.Connection) -> dict[tuple[str, int], str]:
    return {(h, first): f"{title}{f', dated {day}' if day else ''}{f', changes worked in up to {upto}' if upto else ''}" for h, first, title, day, upto in
            con.execute("SELECT hash, page_from, title, dated, text_date FROM paper_part WHERE newer IS NULL").fetchall()}


def ask(con: psycopg.Connection, out: Path, only: Sequence[str], sample: int, sure: str) -> int:
    lib, titles = read_library(con), _titles(con)
    some = [(card, tie) for card, tie in _instructions(lib, only) if sure == "all" or _tie(tie, card, lib)["certain"] == (sure == "only")]
    if sample and sample < len(some):
        some = random.Random(len(some)).sample(some, sample)
    words, seen = Words(lib), set()
    with out.open("w", encoding="utf8") as file:
        for card, tie in some:
            if (name := name_of(card.hash, tie)) not in seen and (one := question(tie, card, lib, words, titles)):
                seen.add(name)
                print(json.dumps(one, ensure_ascii=False), file=file)
    out.with_suffix(".form.json").write_text(json.dumps({"system": SYSTEM, "form": FORM, "asked": ASKED}, ensure_ascii=False), encoding="utf8")
    return len(seen)


def _lines(path: Path) -> Iterable[dict[str, Any]]:
    with path.open(encoding="utf8") as file:
        yield from (json.loads(line) for line in file if line.strip())


def _met(con: psycopg.Connection, questions: Path, answers: Path) -> tuple[Library, list[tuple[dict[str, Any], dict[str, Any], Tie, Card]], int]:
    """(question, its answers, instruction, paper) for every question whose instruction is still there, and how many are gone."""
    lib = read_library(con)
    said: dict[str, dict[str, Any]] = {}
    for one in _lines(answers):
        if isinstance(one.get("said"), dict):
            said.setdefault(one["id"], {})[one["cond"]] = one["said"]
    asked = {one["id"]: one for one in _lines(questions)}
    met = []
    for card, tie in _instructions(lib, sorted({name.split("|")[0] for name in asked})):
        one = asked.get(name_of(card.hash, tie))
        if one and one["piece"] == tie.piece:
            met.append((asked.pop(one["id"]), said.get(one["id"], {}), tie, card))
    return lib, met, len(asked)


def second(con: psycopg.Connection, questions: Path, answers: Path, out: Path) -> tuple[int, int]:
    """The ids that need the second question, one per line."""
    lib, met, _ = _met(con, questions, answers)
    needed = [asked["id"] for asked, said, tie, card in met if ASKED[0] in said and second_needed(asked, said[ASKED[0]], tie, card, lib)]
    out.write_text("".join(f"{one}\n" for one in needed), encoding="utf8")
    return len(needed), len(met)


def judge_all(con: psycopg.Connection, questions: Path, answers: Path, out: Path) -> Counter[str]:
    lib, met, gone = _met(con, questions, answers)
    count: Counter[str] = Counter()
    with out.open("w", encoding="utf8") as file:
        for asked, said, tie, card in met:
            line = judge(asked, said, tie, card, lib)
            count["was certain: " * line["was"]["certain"] + (line["how"] or line["why"].split(":")[0])] += 1
            print(json.dumps(line, ensure_ascii=False), file=file)
    count["questions whose instruction is not there any more"] = gone
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("ask", "second", "judge", "keep", "undo"))
    parser.add_argument("database")
    parser.add_argument("files", nargs="*", type=Path)
    parser.add_argument("--only", nargs="*", default=(), help="beginnings of fingerprints")
    parser.add_argument("--sample", type=int, default=0)
    parser.add_argument("--sure", choices=("all", "only", "no"), default="all")
    parser.add_argument("--by", default="")
    args = parser.parse_args()
    if len(args.files) != {"ask": 1, "second": 3, "judge": 3, "keep": 1, "undo": 0}[args.step] or args.step in ("keep", "undo") and not args.by:
        parser.error("the files or --by are missing, see the first lines of --help")
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        if args.step == "ask":
            print(f"ASKED {ask(con, args.files[0], args.only, args.sample, args.sure)} instructions, each {len(ASKED)} times")
        elif args.step == "second":
            print("SECOND question needed for {} of {}".format(*second(con, *args.files)))
        elif args.step == "judge":
            print("JUDGED " + "; ".join(f"{name} {n}" for name, n in judge_all(con, *args.files).most_common()))
        elif args.step == "keep":
            rows = [(line["paper"], line["id"], Jsonb(line), args.by) for line in _lines(args.files[0]) if line["how"]]
            with con.transaction(), con.cursor() as cur:
                cur.executemany("INSERT INTO tie_read (hash, name, result, by_whom) VALUES (%s, %s, %s, %s)", rows)
            print(f"KEPT {len(rows)}; now run read.links")
        else:
            print(f"UNDONE {con.execute('UPDATE tie_read SET dropped = TRUE WHERE by_whom = %s AND NOT dropped', (args.by,)).rowcount}; now run read.links")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

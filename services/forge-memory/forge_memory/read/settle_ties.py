"""Settle the place of instructions that code alone could not place for certain. A reading model proposes, words on the pages decide.

    python -m forge_memory.read.settle_ties ask forge_law questions.jsonl [--only ab12 ...] [--sample 60] [--sure all|only|no]
    (a model answers questions.jsonl into answers.jsonl: one line per question and order, {"id", "cond", "said": {...}})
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
from .letters import whole_words
from .links import EMPTY, LONG_PROOF, SHORT_PROOF, Card, Library, _bare, _of_main, _put_in, _tie, read_library
from .settle_ask import ASKED, FORM, SYSTEM, Words, name_of, question
from .ties import Tie

FIGURES = str.maketrans("०१२३४५६७८९", "0123456789")
YEAR = re.compile(r"(?<!\d)(?:19|20)\d\d(?!\d)")
SAME_LAW = 0.5  # so many words of the rule's name as the paper gives it must be in the name we know
Verdict = tuple[str, str]  # (how, why)


def _plain(text: str) -> str:
    return _bare(text.translate(FIGURES))


def chosen(asked: Mapping[str, Any], answers: Mapping[str, Mapping[str, Any]]) -> int | None:
    """The passage that both rounds chose: its place in the list, -1 for "none" twice, None when they differ or one is missing."""
    picks = []
    for cond in ASKED:
        said = str(answers.get(cond, {}).get("answer", "")).strip().strip(".()\"'").upper()
        order = asked["orders"][cond]
        if said == "NONE":
            picks.append(-1)
        elif len(said) == 1 and 0 <= ord(said) - 65 < len(order):
            picks.append(order[ord(said) - 65])
        else:
            return None
    return picks[0] if len(picks) == 2 and picks[0] == picks[1] else None


def _text(lib: Library, law: Card, pieces: Iterable[int]) -> str:
    wanted = set(pieces)
    return "\n".join(f"{p.heading}\n{p.body}" for p in lib.pieces.get(law.hash, ()) if p.id in wanted)


def _named_well(said: str, card: Card, law: Card, lib: Library) -> bool:
    """The rule as the paper itself names it must be this rule, in this edition."""
    if not said.strip():
        return bool(lib.cites(card, law))
    if _plain(said) not in _plain(lib.text(card)):
        return False
    years = set(YEAR.findall(said.translate(FIGURES)))
    if law.edition and years and law.edition not in years:
        return False
    words = {w for w in whole_words(said, 4) if w not in EMPTY and w.isascii()}
    known = set(whole_words(law.family, 3))
    return not words or sum(w in known for w in words) >= SAME_LAW * len(words) or bool(lib.cites(card, law))


def _by_number(tie: Tie, law: Card, pieces: Sequence[int], lib: Library) -> int:
    """How many places of the rule have this number, when the passage is one of them; 0 when it is none of them."""
    there = lib.there(law.hash, law)
    top = Label(tie.label.kind, tie.label.number.split(".")[0])
    places = [place for place in _of_main(tie, there)] or [place for place in there.at.get(top, ()) if not place.inside]
    return len(places) if any(set(place.pieces) & set(pieces) for place in places) else 0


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
        same = {one.piece for one in lib.ties(law) if one.label.kind == tie.label.kind and one.label.number.split(".")[0] == tie.label.number.split(".")[0]} | set(_put_in(tie, law, lib))
        return ("read|words", "") if held and same & set(pieces) else ("", "an earlier change, and nothing proves that it holds the words that count")
    count = _by_number(tie, law, pieces, lib)
    holding = {p.id for p in lib.holding(law, tie.old)} if held else set()
    if held and (count or any(len(one) >= LONG_PROOF for one in held) and len(holding) == 1):
        return "read|words", ""
    if count == 1 and not tie.vague:
        return "read|number", ""
    return "", "several places have this number" if count else "the number does not stand there"


def judge(asked: Mapping[str, Any], answers: Mapping[str, Mapping[str, Any]], tie: Tie, card: Card, lib: Library) -> dict[str, Any]:
    """One line for the file of settled instructions."""
    was = _tie(tie, card, lib)
    line = {"id": asked["id"], "paper": card.hash, "first": card.first, "kind": tie.label.kind, "number": tie.label.number, "said": tie.said,
            "was": {"certain": was["certain"], "how": was["how"], "to": [{"paper": p.hash, "page": p.page} for p in _named(lib, was["to"])]}}
    pick = chosen(asked, answers)
    if pick is None:
        return {**line, "how": "", "why": "two answers"}
    if pick == -1:
        return {**line, "how": "read|doubted" if was["certain"] else "", "why": "twice no passage"}
    spot = asked["passages"][pick]
    law = next(c for c in lib.cards[spot["paper"]] if c.first == spot["first"])
    how, why = verdict(tie, card, law, spot["pieces"], [answers[cond] for cond in ASKED], lib)
    if was["certain"] and not set(spot["pieces"]) & set(was["to"]):
        how, why = ("read|doubted", "twice another place") if not how else (how, why)
    elif was["certain"] and not how:
        return {**line, "how": "", "why": f"stays certain; the answer was not proven: {why}"}
    if how in ("", "read|doubted"):
        return {**line, "how": how, "why": why}
    said = answers[ASKED[0]]
    return {**line, "how": how, "why": str(said.get("why", ""))[:200], "action": tie.action, "old": str(said["old_words"])[:300], "new": str(said.get("new_words", ""))[:300],
            "to": {"paper": law.hash, "first": law.first, "page": spot["page"], "opens": spot["opens"], "pieces": len(spot["pieces"])}}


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
        elif to := found_again(one["to"], one["old"], lib):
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


def judge_all(con: psycopg.Connection, questions: Path, answers: Path, out: Path) -> Counter[str]:
    lib = read_library(con)
    said: dict[str, dict[str, Any]] = {}
    for one in _lines(answers):
        if isinstance(one.get("said"), dict):
            said.setdefault(one["id"], {})[one["cond"]] = one["said"]
    asked = {one["id"]: one for one in _lines(questions)}
    count: Counter[str] = Counter()
    with out.open("w", encoding="utf8") as file:
        for card, tie in _instructions(lib, [name.split("|")[0] for name in asked]):
            one = asked.pop(name_of(card.hash, tie), None)
            if one and one["piece"] == tie.piece:
                line = judge(one, said.get(one["id"], {}), tie, card, lib)
                count["was certain: " * line["was"]["certain"] + (line["how"] or line["why"].split(":")[0])] += 1
                print(json.dumps(line, ensure_ascii=False), file=file)
    count["questions whose instruction is not there any more"] = len(asked)
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("ask", "judge", "keep", "undo"))
    parser.add_argument("database")
    parser.add_argument("files", nargs="*", type=Path)
    parser.add_argument("--only", nargs="*", default=(), help="beginnings of fingerprints")
    parser.add_argument("--sample", type=int, default=0)
    parser.add_argument("--sure", choices=("all", "only", "no"), default="all")
    parser.add_argument("--by", default="")
    args = parser.parse_args()
    if len(args.files) != {"ask": 1, "judge": 3, "keep": 1, "undo": 0}[args.step] or args.step in ("keep", "undo") and not args.by:
        parser.error("the files or --by are missing, see the first lines of --help")
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        if args.step == "ask":
            print(f"ASKED {ask(con, args.files[0], args.only, args.sample, args.sure)} instructions, each {len(ASKED)} times")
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

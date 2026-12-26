"""Links inside the library, piece by piece: what a passage points at, and what a changing paper alters in its main rule.

    python -m forge_memory.read.links forge_law            all papers
    python -m forge_memory.read.links forge_law --only ab12cd34ef ...

The links hang on the live reading. A copy of the database carries them along with all numbers of the pieces, so building a search copy does not touch them.
Reading a paper again gives its pieces new numbers and takes the old links away; this program then writes them again, a few minutes for the whole library.
So it runs after reading and after the cards, and before the search copy is made. Safe to run again at any time: a paper's new links replace its old ones at once."""

from __future__ import annotations

import argparse
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .anchors import Anchors, Piece, Place, anchors_of
from .certain import cites_parent, in_the_named_part, is_certain, own_marks, starts_again
from .labels import Label, tidy
from .letters import whole_words
from .refers import Pointer, pointers, targets
from .ties import Tie, ties_of

ACT = re.compile(r"\b(?:act|ordinance|adhiniyam|sanhita|bill)\b")
UNNAMED = {"the Act", "another law", "a national standard"}  # nothing says which paper is meant
NAMED_LAW = re.compile(r"(?:\b(?:of|to|in) (?:the |‘the )?|\|\s*(?:The\s+)?)([A-Z][A-Za-z.]*(?:[\s,&()-]+(?:[A-Z][A-Za-z.]*|and|of|for|the|in|as)){1,14}?[\s)-]+(?:Act|Code|Rules|Regulations?|Bye-?\s?[Ll]aws|Ordinance))\b")
LONG_QUOTE = 4  # so many quoted words that stand only once in a rule prove the place without its number
IN_THE = re.compile(r"\b[Ii]n\s+the\s+(?:said\s+)?((?:[A-Z][\w.&()'-]*|and|of|for|the|in)(?:[\s,]+(?:[A-Z][\w.&()'-]*|and|of|for|the|in)){1,14}?\s+(?:Rules|Regulations|Bye-?\s?[Ll]aws|Act|Code))\W{1,3}(?:19|20)\d\d")
CALLED = re.compile(r"\bmay be called (?:as )?(?:the )?[\"“‘']?((?:[A-Z(][\w.()&-]*|and|of|for|the|in|to)(?:[\s,]+(?:[A-Z(][\w.()&-]*|and|of|for|the|in|to)){2,20})")
EMPTY = {"the", "and", "for", "said", "principal", "amendment", "act", "rules", "regulations", "regulation", "code", "ordinance", "section"}
MOST_OF_CHANGE = 12
SAME_THING = 0.35  # so many of the words of a row must stand in the rule
SHORT_PROOF, LONG_PROOF = 12, 28  # letters of quoted old words: enough together with a number, enough alone
RULE_WORD = re.compile(r"\b(?:rule|regulation|section|bye-?\s?law)s?\b|नियम|विनियम|उपविधि|धारा", re.I)  # "rule 20" is never item 20 of a form
OF_RULES = re.compile(r"\b(?:rule|regulation|bye-?\s?law)s?\W{0,3}(?:no\W{0,3})?$|(?:नियम|विनियम|उपविधि)\W{0,3}$", re.I)
OF_THE_ACT = re.compile(r"^\W*(?:\(\w{1,5}\)\W*)*of\s+the\s+(?:said\s+)?(?:Act|Ordinance)\b", re.I)
WITHIN = re.compile(r"^\W*(?:\(?\w{1,4}\W+)?in\s+(?:the\s+)?(?:said\s+)?(?:rule|regulation|section|bye-?\s?law|clause)\b", re.I)  # words put into a rule, not a new rule
FIRST = {True: 6, False: 3}  # pieces that come along: a long table whole, an annexure or a rule with its beginning


@dataclass(frozen=True)
class Card:
    hash: str
    first: int
    last: int
    family: str
    place: int | None
    role: str
    day: date | None
    latest: bool
    final: bool = True
    item: int | None = None
    number: str = ""
    edition: str = ""  # the year in its title
    issued: tuple[date, ...] = ()  # its own day and its start; `day` of a worked-in text is the day up to which it is worked in


@dataclass
class Library:
    cards: Mapping[str, Sequence[Card]]
    pieces: Mapping[str, Sequence[Piece]]
    anchors: dict[tuple[str, int], Anchors]
    families: Mapping[str, str]  # a law as a paper names it -> its short name here
    altered: dict[Card, list[Tie]] = field(default_factory=dict)
    plain: dict[tuple[str, int], dict[int, str]] = field(default_factory=dict)
    said: dict[Card, str] = field(default_factory=dict)
    marks: dict[Card, tuple[set[str], set[date]]] = field(default_factory=dict)
    by_words: dict[frozenset[str], set[str]] = field(default_factory=dict)
    cited: dict[tuple[Card, Card], str] = field(default_factory=dict)
    laws_said: dict[Card, list[tuple[int, int, str]]] = field(default_factory=dict)
    settled: Mapping[str, Mapping[str, Any]] = field(default_factory=dict)  # name of an instruction -> what reading it settled

    def of(self, paper: str, card: Card | None) -> tuple[tuple[str, int], Sequence[Piece]]:
        """The pieces of one part of a paper: behind a change of 2020 the whole rule of 2019 may be printed, and its "rule 8" is another one."""
        pieces = self.pieces.get(paper, ())
        if card is None or len(self.cards.get(paper, ())) < 2:
            return (paper, 0), pieces
        return (paper, card.first), [p for p in pieces if card.first <= p.page <= card.last]

    def holding(self, card: Card, words: Sequence[str]) -> list[Piece]:
        """The passages of a paper in which one of these words stands, spaces and signs aside."""
        key, pieces = self.of(card.hash, card)
        if key not in self.plain:
            self.plain[key] = {p.id: _bare(p.body) for p in pieces if p.kind != "page"}
        wanted = [bare for one in words if len(bare := _bare(one)) >= SHORT_PROOF]
        some = {i for i, body in self.plain[key].items() if any(one in body for one in wanted)} if wanted else set()
        return [p for p in pieces if p.id in some]

    def ties(self, card: Card) -> list[Tie]:
        """What a changing paper alters, worked out once."""
        if card not in self.altered:
            some = [p for p in self.pieces.get(card.hash, ()) if self.card_at(card.hash, p.page) is card]
            some = _under_its_law(some, card.family)
            self.altered[card] = [tie for tie in ties_of(some, own_act=bool(ACT.search(card.family))) if not _names_another_law(tie, card.family) and not _other_kind(tie, card.family)]
        return self.altered[card]

    def text(self, card: Card) -> str:
        if card not in self.said:
            self.said[card] = "\n".join(p.body for p in self.pieces.get(card.hash, ()) if card.first <= p.page <= card.last)
        return self.said[card]

    def marks_of(self, law: Card) -> tuple[set[str], set[date]]:
        """Numbers and days by which a paper can cite this rule: from all texts of the same edition that we hold."""
        if law not in self.marks:
            numbers: set[str] = set()
            days: set[date] = set()
            for one in (c for some in self.cards.values() for c in some if c.family == law.family and c.place == law.place and c.edition == law.edition and c.role in ("main", "consolidated")):
                pages: dict[int, str] = defaultdict(str)
                for p in self.pieces.get(one.hash, ()):
                    if one.first <= p.page <= min(one.last, one.first + 2):
                        pages[p.page] += p.body + "\n"
                more, some_days = own_marks(pages, one.issued)
                numbers |= more | ({one.number} if one.number else set())
                days |= some_days
            self.marks[law] = numbers, days
        return self.marks[law]

    def cites(self, card: Card, law: Card) -> str:
        """ "number", "date" or "": by what this change names that rule."""
        if (card, law) not in self.cited:
            self.cited[card, law] = cites_parent(self.text(card), *self.marks_of(law), card.day)
        return self.cited[card, law]

    def other_law(self, tie: Tie, card: Card) -> str:
        """A paper that changes two rules in turn, "In the X Rules, 2019, ...": the family of the last one named before this instruction, if it is another one that we hold."""
        if not self.by_words:
            for one in {c.family for some in self.cards.values() for c in some if c.role in ("main", "consolidated")}:
                self.by_words.setdefault(frozenset(_law_words(one)), set()).add(one)
        if card not in self.laws_said:
            self.laws_said[card] = [(p.seq, m.start(), m[1]) for p in sorted(self.pieces.get(card.hash, ()), key=lambda p: p.seq) if card.first <= p.page <= card.last for m in IN_THE.finditer(p.body)]
        if not self.laws_said[card]:
            return ""
        own = next(p for p in self.pieces[card.hash] if p.id == tie.piece)
        at = own.body.find(tie.said[:60])
        here = (own.seq, at + len(tie.said) if at >= 0 else len(own.body))
        last = next((name for seq, start, name in reversed(self.laws_said[card]) if (seq, start) < here), "")
        words = frozenset(_law_words(last))
        same = self.by_words.get(words, set())
        if len(words) < 2 or len(same) != 1 or words == frozenset(_law_words(card.family)):
            return ""
        other = next(iter(same))  # a gazette may misprint the name once: the paper must cite that other rule by its number or day too
        return other if any(self.cites(card, law) == "number" for law in self.mains(card, other)) else ""

    def there(self, paper: str, card: Card | None) -> Anchors:
        key, pieces = self.of(paper, card)
        if key not in self.anchors:
            self.anchors[key] = anchors_of(pieces)
        return self.anchors[key]

    def card_at(self, paper: str, page: int) -> Card | None:
        return next((c for c in self.cards.get(paper, ()) if c.first <= page <= c.last), None)

    def mains(self, card: Card, family: str = "") -> list[Card]:
        """The main texts a change belongs to: the one that counts today first, then the newest. A change of the rules of 2019 is no change of those of 2011, unless it cites them itself."""
        same = [c for some in self.cards.values() for c in some if c.role in ("main", "consolidated") and c.family == (family or card.family) and c.place == card.place and c is not card]
        if not family and card.edition and any(c.edition not in ("", card.edition) for c in same):
            mine = [c for c in same if c.edition in ("", card.edition)]
            same = mine or [c for c in same if self.cites(card, c) == "number"]
        return sorted(same, key=lambda c: (not c.latest, -(c.day or date.min).toordinal()))

    def earlier(self, card: Card) -> list[Card]:
        """Changes of the same rule before this one, newest first."""
        same = [c for some in self.cards.values() for c in some if c.role == "change" and c.family == card.family and c.place == card.place and c.hash != card.hash]
        return sorted((c for c in same if c.final and c.day and card.day and c.day < card.day), key=lambda c: -c.day.toordinal())

    def named(self, law: str, card: Card | None) -> list[Card]:
        """The one law with this name. Two laws with one name in two places: only the one of the same place."""
        family = self.families.get(law)
        same = [c for some in self.cards.values() for c in some if family and c.family == family and c.role in ("main", "consolidated")]
        if len({c.place for c in same}) > 1:
            same = [c for c in same if card and c.place == card.place]
        return sorted(same, key=lambda c: (not c.latest, -(c.day or date.min).toordinal()))


def _under_its_law(pieces: Sequence[Piece], family: str) -> list[Piece]:
    """A gazette holds many papers. After "This Act may be called the ... Tax (Amendment) Act" come the changes of that law, until the next one names itself."""
    out, own = [], True
    for piece in sorted(pieces, key=lambda p: p.seq):
        if called := CALLED.findall(piece.body):
            words = [_law_words(name) for name in called]
            own = any(len(one) < 2 or len(one & set(family.split())) >= 0.6 * len(one) for one in words)
        if own:
            out.append(piece)
    return out


def _law_words(name: str) -> set[str]:
    return set(re.findall(r"[a-z]{3,}", name.lower().replace("bye-laws", "byelaws").replace("bye laws", "byelaws"))) - EMPTY


def _spread(places: Sequence[Place], table: bool) -> list[list[int]]:
    return [[piece, n] for n, place in enumerate(places[:4]) for piece in place.pieces[:FIRST[table]]]


def _pointer(piece: Piece, one: Pointer, paper: str, card: Card | None, lib: Library) -> dict[str, Any] | None:
    row = {"piece": piece.id, "said": one.said, "label": str(one.label), "to": [], "other": False, "item": None}
    table = one.label.kind == "table"
    if not one.law:
        found = [place for place in targets(piece, one.label, lib.there(paper, card)) if not (place.inside and one.label.kind == "clause" and RULE_WORD.search(one.said))]
        if found:
            return {**row, "to": _spread(found, table)}
        if lib.there(paper, card).only_itself(one.label, piece.id):
            return None
    if one.law in UNNAMED:
        return None
    if card and card.role == "change" and (not one.law or one.law == "the main rule"):
        laws = lib.mains(card)[:1]
    else:
        laws = lib.named(one.law, card)[:1] if one.law else []
    for law in laws:
        found = lib.there(law.hash, law).find(one.label)
        if found:
            return {**row, "to": _spread(found, table), "other": True}
    if one.law and one.law != "the main rule":
        row["said"] = f"{one.said} of {one.law}"
        if laws:
            return {**row, "item": laws[0].item}
    return row


def _bare(text: str) -> str:
    return re.sub(r"[\W_]+", "", text.lower())


def _alike(row: str, text: str) -> bool:
    """A row "45 | Penalty for ..." speaks of rule 45 only when its old text is about the same thing."""
    words = set(whole_words(row, 5))
    return bool(words) and sum(word in text.lower() for word in words) >= SAME_THING * len(words)


def _proven(tie: Tie, law: Card, lib: Library) -> list[int]:
    """The rule by its number, checked by the old words the instruction quotes. The words win when they stand in one spot only and the number leads elsewhere."""
    places = _of_main(tie, lib.there(law.hash, law))
    if tie.row and tie.label.kind == "clause" and not re.match(r"\d+\.\d", tie.label.number):
        places = [place for place in places if _alike(tie.row, " ".join(p.body for p in lib.pieces[law.hash] if p.id in place.pieces))]
    by_number = [piece for place in places for piece in place.pieces]
    holding = lib.holding(law, tie.old) if tie.old else []
    if not holding:
        return by_number
    right = [piece for place in places if {p.id for p in holding} & set(place.pieces) for piece in place.pieces]
    if right:
        return right
    top = tie.label.number.split(".")[0]
    long = lib.holding(law, [one for one in tie.old if len(_bare(one)) >= LONG_PROOF])
    near = [p for p in holding if tie.label.kind != "clause" or not p.key or tidy("clause", p.key).split(".")[0] == top]
    for some, most in ((near, 3), (long, 2)):
        if 0 < len(some) <= most:
            return [p.id for p in some]
    return by_number


def _of_main(tie: Tie, there: Anchors) -> list[Place]:
    """Clause 2.15 that the main rule does not hold is not chapter 2; rule 2(15) is in rule 2."""
    label = tie.label
    if label.kind == "clause" and (point := re.search(r"(?<![\d.])(\d{1,3}(?:\s?\.\s?\d{1,3})+)", tie.said)) and label not in there.at:
        whole = Label("clause", re.sub(r"\s", "", point[1]))
        if label.number.startswith(whole.number) and not any(Label("clause", whole.number.rsplit(".", n)[0]) in there.at for n in range(whole.number.count("."))):
            return []
    places = [place for place in there.find(label) if not place.inside][:4]
    if not places and tie.action == "insert" and not (WITHIN.match(tie.said) and tie.old):  # "insertion of new rule 112", "section 18-C": it goes behind the one before
        places = next((found for one in _before(label) if (found := [p for p in there.at.get(one, ()) if not p.inside][:2])), [])
    return places


def _before(label: Label) -> list[Label]:
    if label.kind != "clause" or not (hit := re.match(r"^(\d+)([a-z]?)$", label.number)):
        return []
    number, letter = int(hit[1]), hit[2]
    return [Label("clause", f"{number}{chr(c)}") for c in range(ord(letter) - 1, 96, -1)] + [Label("clause", str(number))] if letter else [Label("clause", str(number - 1))]


def _names_another_law(tie: Tie, family: str) -> bool:
    """A paper that changes several laws at once: "section 3A of the Indian Stamp Act" is not section 3A of this one."""
    named = NAMED_LAW.search(tie.said)
    words = _law_words(named[1]) if named else set()
    return len(words) > 1 and len(words & set(family.split())) < 0.6 * len(words)


def _other_kind(tie: Tie, family: str) -> bool:
    """ "Rule 8" is not section 8 of an Act, and "section 5 of the Act" is not rule 5 of the rules made under it."""
    if tie.label.kind != "clause" or not (hit := re.search(rf"(?<![\w.]){re.escape(tie.label.number.split('.')[0])}(?![\d])", tie.said, re.I)):
        return False
    return bool(OF_RULES.search(tie.said[:hit.start()]) if ACT.search(family) else OF_THE_ACT.match(tie.said[hit.end():]))


def _put_in(tie: Tie, law: Card, lib: Library) -> list[int]:
    """ "After rule 19, the following rule shall be inserted: "19A. ...": the new number stands only in the new words."""
    if tie.label.kind != "clause" or not (hit := re.match(r"^(\d+)-?([a-z]{1,2})$", tie.label.number.split(".")[0])):
        return []
    behind = {one.piece for one in lib.ties(law) if one.label.kind == "clause" and one.action in ("insert", "new_text")}
    head = re.compile(rf"(?:^|[\"“”‘'\[\n:])\W*{hit[1]}\s?-?\s?{hit[2]}\s?[.:\-–—(]", re.I)
    return [p.id for p in lib.pieces.get(law.hash, ()) if p.id in behind and head.search(p.body)][:MOST_OF_CHANGE]


def _of_earlier_change(tie: Tie, card: Card, lib: Library) -> list[int]:
    """A rule 19-A that an earlier change put in, or a rule it wrote anew, is not in the main text. A bare "3." there is only the third point of that change."""
    wanted = [one for one in tie.old if len(_bare(one)) >= SHORT_PROOF]
    top = tie.label.number.split(".")[0] if tie.label.kind == "clause" and not re.search(r"\d\.\d", tie.said) else tie.label.number
    for law in lib.earlier(card):
        own = tie.label.kind != "clause" or top[-1:].isalpha()
        if own and (places := lib.there(law.hash, law).at.get(Label(tie.label.kind, top), ())):
            return [piece for place in places[:2] for piece in place.pieces]
        if put_in := _put_in(tie, law, lib):
            return put_in
        if same := [one.piece for one in lib.ties(law) if one.label.kind == tie.label.kind and one.label.number.split(".")[0] == top and one.action in ("replace", "insert", "new_text")]:
            if own or not wanted or {p.id for p in lib.holding(law, wanted)} & set(same):  # the old words are of another clause of that rule
                return same[:MOST_OF_CHANGE]
    return []


def _written_anew(tie: Tie, card: Card, lib: Library, to: Sequence[int]) -> list[int]:
    """The passages of an earlier change, later than the main text, that replaced this very rule or put something into it."""
    top = tie.label.number.split(".")[0] if tie.label.kind == "clause" else tie.label.number
    since = min((law.day for law in lib.mains(card) if law.day and any(lib.card_at(law.hash, p.page) is law and p.id in to for p in lib.pieces[law.hash])), default=None)
    for law in lib.earlier(card):
        if since and law.day and law.day <= since:
            break
        if same := [one.piece for one in lib.ties(law) if one.label.kind == tie.label.kind and (one.label.number.split(".")[0] if one.label.kind == "clause" else one.label.number) == top
                    and one.action in ("replace", "insert", "new_text")]:
            return list(dict.fromkeys(same))[:MOST_OF_CHANGE]
    return []


_ALL_OUT = r"\W{0,4}(?:(?:shall|is|are|stands?|has|have|hereby|be|been)\s+)+(?:omitted|deleted)\b"


def _takes_all_out(tie: Tie) -> bool:
    """ "Table 13 shall be omitted": then it no longer counts, whichever earlier change had written it anew."""
    name = r"table\W{0,4}" if tie.label.kind == "table" else r"(?:rule|regulation|section|bye-?\s?law)s?\W{0,3}(?:no\W{0,3})?"
    return tie.action == "delete" and bool(re.search(rf"\b{name}{re.escape(tie.label.number)}{_ALL_OUT}", tie.said, re.I))


def _stand_there(tie: Tie, to: Sequence[int], card: Card, lib: Library) -> bool:
    """Do the quoted old words stand in the passages the instruction is tied to?"""
    return any({p.id for p in lib.holding(law, tie.old)} & set(to) for law in (*lib.mains(card)[:3], *lib.earlier(card)))


def _spot(tie: Tie, law: Card, to: Sequence[int], lib: Library) -> str:
    """How sure the place in the main rule is: the quoted old words stand there, exactly one place has the number, or it is a guess."""
    there = lib.there(law.hash, law)
    places = [place for place in there.at.get(tie.label, ()) if not place.inside]
    hit = [place for place in places if set(place.pieces) & set(to)]
    if not in_the_named_part(tie.said, tie.label, " ".join(p.heading for p in lib.pieces[law.hash] if p.id in to)):
        return "other part"
    if any(starts_again(place, tie.label, there) for place in hit):
        return "starts again"
    if tie.old:
        holding = {p.id for p in lib.holding(law, tie.old)}
        if not holding & set(to):
            return "missing"
        inside = holding & {piece for place in hit for piece in place.pieces}
        return "words" if inside or (len(holding) == 1 and all(len(one.split()) >= LONG_QUOTE for one in tie.old) and not places) else "elsewhere"
    return "number" if len(places) == 1 and hit else "behind" if not places else "several"


def _tie(tie: Tie, card: Card, lib: Library) -> dict[str, Any]:
    found = []
    for law in lib.mains(card, lib.other_law(tie, card))[:3]:
        if to := _proven(tie, law, lib):
            found.append((lib.cites(card, law), _spot(tie, law, to, lib), to))
    if any(cited for cited, _, _ in found):  # the edition that the paper names, and no other
        found = [one for one in found if one[0]]
    to = [piece for _, _, some in found for piece in some]
    later = _written_anew(tie, card, lib, to) if to and not all(spot == "words" for _, spot, _ in found) else []
    if later:  # an earlier change wrote this rule anew, or put a part into it: its text comes first, and nobody can say for certain which one is meant
        found, to = found if _takes_all_out(tie) else [(cited, "changed before", some) for cited, _, some in found], [*later, *to]
    to = to or _of_earlier_change(tie, card, lib)
    certain = bool(found) and not tie.vague and all(is_certain(cited, spot) for cited, spot, _ in found)
    how = "/".join(sorted({f"{cited or '-'}|{spot}" for cited, spot, _ in found})) or ("-|earlier" if to else "")
    return {"piece": tie.piece, "kind": tie.label.kind, "number": tie.label.number, "action": tie.action, "said": tie.said, "to": to, "certain": certain, "how": how,
            "proof": _stand_there(tie, to, card, lib) if tie.old and to else None}


def links_of(paper: str, lib: Library) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """All pointers of a paper, and for a changing paper what it alters. Places that were settled by reading come last and win."""
    from .settle_ask import name_of  # both build on this module
    from .settle_ties import put_on

    points, ties = [], []
    pieces = lib.pieces[paper]
    for piece in pieces:
        card = lib.card_at(paper, piece.page)
        if piece.kind != "page":
            found = pointers(piece, own_act=bool(card and ACT.search(card.family)), change=bool(card and card.role == "change"))
            points += [row for one in found if (row := _pointer(piece, one, paper, card, lib))]
    for card in lib.cards.get(paper, ()):
        if card.role == "change":
            mine = lib.ties(card)
            made = _with_neighbours([_tie(tie, card, lib) for tie in mine])
            ties += put_on(made, {n: name_of(paper, tie) for n, tie in enumerate(mine) if tie.action != "new_text"}, lib.settled, lib) if lib.settled else made
    return points, ties


def _with_neighbours(ties: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """ "Amendment to bye-law 6.0, deviations: Table 2A": where the rule has no title "Table 2A", bye-law 6.0 of the same sentence is the place, though not a certain one."""
    known = {(tie["piece"], tie["said"]): tie["to"] for tie in ties if tie["to"]}
    return [{**tie, "to": to, "how": "-|same sentence"} if not tie["to"] and tie["action"] != "new_text" and (to := known.get((tie["piece"], tie["said"]))) else tie for tie in ties]


def read_library(con: psycopg.Connection) -> Library:
    pages = dict(con.execute("SELECT piece_id, min(page) FROM piece_place GROUP BY 1").fetchall())
    titles = dict(con.execute("SELECT piece_id, title FROM grid WHERE title IS NOT NULL AND piece_id IS NOT NULL").fetchall())
    pieces: dict[str, list[Piece]] = defaultdict(list)
    for paper, i, seq, kind, key, heading, body in con.execute(
            "SELECT r.hash, p.id, p.seq, p.kind, p.clause_key, COALESCE(p.heading, ''), p.body FROM reading r JOIN piece p ON p.reading_id = r.id WHERE r.live ORDER BY p.reading_id, p.seq"):
        pieces[paper].append(Piece(i, seq, kind, key, heading, body, pages.get(i, 0), titles.get(i, "")))
    cards: dict[str, list[Card]] = defaultdict(list)
    for row in con.execute(
            "SELECT p.hash, p.page_from, p.page_to, COALESCE(p.family, ''), p.place_id, p.role, COALESCE(p.text_date, p.dated, p.starts), s.code = 'latest', p.stage = 'final', "
            "(SELECT min(v.item_id) FROM item_version v WHERE v.hash = p.hash), CASE WHEN p.proof @> '[{\"field\": \"number not proven\"}]' THEN '' ELSE COALESCE(p.number, '') END, COALESCE(substring(split_part(p.title, ': ' || p.role, 1) from '(?:19|20)\\d\\d(?!-\\d\\d-\\d\\d)'), ''), array_remove(ARRAY[p.dated, p.starts], NULL) FROM paper_part p CROSS JOIN LATERAL part_standing(p.id) s WHERE p.newer IS NULL"):
        cards[row[0]].append(Card(*row[:-1], tuple(row[-1])))
    return Library(cards, pieces, {}, {})


def _families(con: psycopg.Connection, lib: Library) -> dict[str, str]:
    said = sorted({one.law for some in lib.pieces.values() for piece in some if piece.kind != "page" for one in pointers(piece) if one.law and one.law not in UNNAMED})
    return {law: family for law, family in con.execute("SELECT n, tidy_family(n) FROM unnest(%s::text[]) n", (said,)) if family}


def write(settings: Settings, database: str, only: Iterable[str] = ()) -> Counter[str]:
    count: Counter[str] = Counter()
    with login(settings, database, "worker", autocommit=True) as con:
        lib = read_library(con)
        lib.families = _families(con, lib)
        lib.settled = dict(con.execute("SELECT DISTINCT ON (name) name, result FROM tie_read WHERE NOT dropped ORDER BY name, id DESC").fetchall())
        start = tuple(only)
        for paper in sorted(p for p in lib.pieces if not start or p.startswith(start)):
            points, ties = links_of(paper, lib)
            con.execute("SELECT save_links(%s, %s, %s)", (paper, Jsonb(points), Jsonb(ties)))
            count["papers"] += 1
            for row in points:
                count[f"{row['label'].split()[0]} pointers"] += 1
                count[f"{row['label'].split()[0]} joined"] += bool(row["to"])
            real = [t for t in ties if t["action"] != "new_text"]
            count["instructions"] += len(real)
            count["instructions tied"] += sum(bool(t["to"]) for t in real)
            count["tied with old words"] += sum(t["proof"] is not None for t in real)
            count["old words found there"] += sum(t["proof"] is True for t in real)
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--only", nargs="*", default=(), help="beginnings of fingerprints; empty means all papers")
    args = parser.parse_args()
    count = write(Settings.from_env(), args.database, args.only)
    print(f"LINKS: {count.pop('papers', 0)} papers; " + "; ".join(f"{name} {n}" for name, n in sorted(count.items())), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

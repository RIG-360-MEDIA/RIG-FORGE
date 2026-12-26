"""Our model reads passages and answers from them; what it writes is checked by code and looked at a second time."""

from __future__ import annotations

import re
from collections.abc import Sequence
from functools import partial

from ..read.ask import Model
from ..search.found import Hit
from ..search.looked import DOUBTFUL
from . import cuts, diary
from .beside import _shares, _topic
from .check import Part, _sentences, check
from .fits import case_of
from .measures import facts_of
from .proof import proven
from .side import side_by_side
from .sources import ALL_SOURCES, ANSWER, ANSWER_FORM, OFFICE_SOURCES, SHORT_FORM, all_sources

TONGUE = {"en": "English", "hi": "Hindi in Hindi letters", "hinglish": "Hindi in English letters"}
CLOSE = 4  # passages in a closer reading: among many, our model overlooks a line that stands in the first of them
ASKING = re.compile(r"\b(?:how|what|can|does|tell|want|need|please|kitn[aeiou]|kya|kaise|kaun\w*|chahiye|hona|hoga|sakte|sakta|karna|mera|mere|meri|hai|hain)\b|कितन[ाेी]|क्या|कैसे|कौन\S*|चाहिए|होना|सकते|मेर[ाेी]", re.I)
SHORT_ROOM = 26000  # letters of a first reading that is kept short (cuts.py)
ALONE, SPEAKS = 2, 0.6  # passages that are read once more alone before "not there" is believed, and how much of the question one line of them must name


def speak_of_it(question: str, hits: Sequence[Hit]) -> list[int]:
    """The passages in which one sentence or row has nearly everything that is asked for. A "not there" about these is not believed at once."""
    asked = _topic(ASKING.sub(" ", question))
    if not asked:
        return []
    best = {n: max((sum(_shares({word}, _topic(line)) for word in asked) / len(asked) for line in _sentences(f"{hit.heading}\n{hit.body}")), default=0) for n, hit in enumerate(hits) if hit.origin == "law"}
    return [n for n in sorted(best, key=lambda n: (-best[n], n)) if best[n] >= SPEAKS][:ALONE]


def not_sure_tables(question: str, also: Sequence[str], hits: Sequence[Hit]) -> list[Hit]:
    """Tables that speak of the thing asked for and could not be read for certain: when nothing was found, the person is told to look there."""
    def share(hit: Hit) -> float:
        there = _topic(f"{hit.above}\n{hit.body}")
        return max((sum(_shares({word}, there) for word in asked) / len(asked) for asked in (_topic(ASKING.sub(" ", text)) for text in (question, *also)) if asked), default=0)

    best = {n: share(hit) for n, hit in enumerate(hits) if hit.look in DOUBTFUL}
    return [hits[n] for n in sorted(best, key=lambda n: (-best[n], n)) if best[n] >= SPEAKS][:2]


class Reader:
    def __init__(self, model: Model, *, second_look: bool = True) -> None:
        self.model, self.second_look = model, second_look

    def read(self, question: str, said: str, language: str, hits: Sequence[Hit], also: Sequence[str] = (),
              *, closer: bool = True, repair: bool = True) -> tuple[str, list[Part], str, Sequence[Hit]]:
        """said: the words of the person. Only figures from there may be repeated without proof.
        When nothing comes out, the passages that the model named and the first ones are read once more, few at a time."""
        if not hits:
            return "not_there", [], "", hits
        closer = closer and len(hits) > CLOSE
        if closer and cuts.on("short_hand"):
            verdict, parts, detail, _ = self.once(question, said, language, hits, also, repair=False, room=SHORT_ROOM)
            if parts:
                return verdict, parts, detail, hits
        verdict, parts, detail, named = self.once(question, said, language, hits, also, repair=repair and not closer)
        if parts or not closer:
            return verdict, parts, detail, hits
        close = list(dict.fromkeys([*named, *range(len(hits))]))[:CLOSE]
        changed_by = {change for n in close for change in hits[n].changes}
        close += [n for n, hit in enumerate(hits) if hit.piece in changed_by and n not in close]
        # a few passages, and then one alone at full length: here our model overlooks nothing
        tries = [partial(self.once, question, said, language, some, also, repair=True) for some in ([hits[n] for n in sorted(close)], *([hits[n]] for n in speak_of_it(" ".join([question, *also]), hits)))]
        for again in side_by_side(tries, len(tries)) if cuts.on("tries_together") else (once() for once in tries):
            if again[1]:
                return (*again[:3], hits)
        return verdict, parts, detail, hits

    def once(self, question: str, said: str, language: str, hits: Sequence[Hit], also: Sequence[str], *, repair: bool, room: int = ALL_SOURCES) -> tuple[str, list[Part], str, list[int]]:
        """One reading, checked. The last value: the passages that the model spoke of, by their place in the list."""
        sources = all_sources(hits, facts_of(said), " ".join([question, *also]), room)
        case = case_of(said, " ".join([question, *also]))
        asked = f"====\n{sources}\n====\nLanguage of the answer: {TONGUE[language]}\nQuestion: {question}"
        system = ANSWER + OFFICE_SOURCES if any(hit.origin != "law" for hit in hits) else ANSWER
        form = SHORT_FORM if cuts.on("short_notes") else ANSWER_FORM
        raw = self.model.ask(system, asked, form)
        read = {"question": question, "handed": [{"piece": hit.piece, "paper": hit.file, "page": hit.page, "letters": len(hit.body)} for hit in hits], "sources": sources}
        parts, wrong = check(raw["parts"], hits, said, case, language)
        if wrong and not parts and repair:
            again = self.model.ask(system, f"{asked}\n\nYour last answer was refused:\n" + "\n".join(wrong[:4]), form)
            diary.note("refused", raw=raw, wrong=wrong)
            raw, (parts, wrong) = again, check(again["parts"], hits, said, case, language, last=True)
        diary.note("read", **read, raw=raw, wrong=wrong, held=[part.text for part in parts])
        named = [n - 1 for n in (*(part["source"] for part in raw["parts"]), *map(int, re.findall(r"\[(\d{1,2})\]", raw.get("where", "")))) if 0 < n <= len(hits)]
        if raw["verdict"] == "not_there":
            return raw["verdict"], [], raw["detail"], named
        if not self.second_look or not parts:
            return raw["verdict"], parts, raw["detail"], named
        return raw["verdict"], proven(self.model, parts, question, case), raw["detail"], named

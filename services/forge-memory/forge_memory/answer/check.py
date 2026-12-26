"""Checks on every part of an answer. A part that fails is thrown away; it is never repaired by guessing."""

from __future__ import annotations

import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any

from rapidfuzz import fuzz

from ..read.letters import whole_words
from ..read.numbers import UNCLEAR, numbers
from ..search.found import Hit
from ..search.looked import BROKEN, DOUBTFUL
from .digits import NUMBER_WORDS, in_digits as _in_digits  # noqa: F401  the marking of exams reads them here
from .fits import Case, Fit, case_of, fit, ranges_in, says_itself
from .measures import _measures, column_units, facts_of, filled_rows, meant, misfit, table_top, units_of
from .words import say

SAME = 90
# "page 4" or "rule 5" in an answer is a pointer, not a figure that needs proof.
# "Table-13" too, as many papers print it; but "by the table - 9 m" says a figure.
_NAMES = "page|rule|clause|table|byelaw|bye-law|regulation|section|पन्ना|पृष्ठ|नियम|तालिका"
_UNIT = r"(?:m|mm|cm|km|ft|feet|sq|sqm|metres?|meters?|percent|per|storeys?|floors?|%|मी|मीटर|वर्ग|प्रतिशत|फुट|मंजिल)"
POINTER = re.compile(rf"\b(?:{_NAMES})(?:\s*(?:no\.?\s*)?\d+(?:[.()]\w+\)?)*|[-–—]\d+(?:[.()]\w+\)?)*(?!\d|\.\d|\s*{_UNIT}(?!\w)))", re.I)
TORN = re.compile(r"(?<=\d) \.(?=\d)")  # "1 .5", as some pages are printed: one figure, not two
NOT = re.compile(r"\b(?:not|no|unless|except|without|neither|nor|prohibited|नहीं|नही|न|बिना|सिवाय|छोड़कर)\b|(?<=\s)(?:नहीं|नही|न|बिना)(?=\s)", re.I)
SOURCE = re.compile(r"\bsources?\s*\[?\d", re.I)
LINK = re.compile(r"https?:|www\.|\]\(|<\w+", re.I)
@dataclass(frozen=True)
class Part:
    text: str
    words: str
    source: Hit
    unclear: bool = False
    based_on: tuple[Hit, ...] = ()  # for a sum: the pages its figures come from
    shown: str = ""  # the whole sentence or row of the page that holds the words
    only_for: str = ""  # the special case that the rule is made for, when the question did not ask about it
    case_left: str = ""  # the special case that the question names and the rule does not speak of
    left_open: str = ""  # what the question asks for and no point of this reading gives
    undecided: str = ""  # a fact the person did not say and that decides which of several figures counts
    held: bool = False  # held against the later papers, whatever came out
    change_seen: bool = False  # read together with the later papers that change its clause, and it stayed
    overtaken: Hit | None = None  # a later paper has new words for this very point, and no figure of it could be proved: the old figure must not go out
    unlooked: bool = False  # the second look was not made: the AI was away or too slow
    beside: tuple[tuple[str, int], ...] = ()  # provisos, exceptions and bans that belong to the rule: the words of the page, and the page
    only_if: tuple[tuple[str, str], ...] = ()  # what the rule asks for and the person did not say: kind and words


def _plain(text: str) -> str:
    return re.sub(r"[^\w.]+|(?<!\d)\.|\.(?!\d)|_+", " ", text.lower()).strip()


_HINDI_COUNT = re.compile(rf"(?<![\w\u0900-\u097f])({'|'.join(word for word in NUMBER_WORDS if word > '~')})\s+(?=वर्ष|साल|माह|मह[ीि]न|दिन|मी|फ[ीु]ट|फ़|इंच|प्रतिशत|से\.?\s*मी|वर्ग|गज|एकड़|हेक्ट|मंज|तल|सीढ़|जीन|कार|लिफ्ट|कमर|इकाई)")


def _figures(text: str) -> set[str]:
    """All figures as plain values: 3, 3.0 and 3.00 are the same."""
    text, out = _in_digits(TORN.sub(".", text)), set()
    for number in numbers(text):
        try:
            out.add(f"{float(number.replace(',', '.')):g}")
        except ValueError:
            out.add(number)
    return out | {NUMBER_WORDS[w] for w in re.findall(r"[a-z-]+", text.lower()) if w in NUMBER_WORDS} | {NUMBER_WORDS[w] for w in _HINDI_COUNT.findall(text)}


def _words_as_figures(text: str) -> set[str]:
    """Every Hindi number word, also without a unit. Only for the page: in an answer "एक भवन" is just "a building"."""
    return {NUMBER_WORDS[word] for word in whole_words(text) if word in NUMBER_WORDS}


def _of_heading(source: Hit) -> set[str]:
    """The measures in the heading above a table ("... up to 12 m high"). A bare number there is that of the table or the rule."""
    return {f"{value:g}" for _, _, value, unit in _measures(source.above) if unit}


def _joined(text: str) -> str:
    """"1 000" and "12 50 000" with gaps between the groups, as some papers print them. Read as one figure besides, never instead."""
    return re.sub(r"(?<=\d)[ \u00a0\u2009](?=(?:\d{2}[ \u00a0\u2009])*\d{3}(?!\d))", "", text)


def _found(words: str, body: str) -> tuple[int, int] | None:
    """Where these words stand in the plain text of the page. Small slips are allowed, other figures are not."""
    wanted, there = _plain(words), _plain(body)
    if len(wanted) < 4:
        return None
    if wanted in there:
        return there.index(wanted), there.index(wanted) + len(wanted)
    if len(there) < len(wanted):
        return None
    match = fuzz.partial_ratio_alignment(wanted, there, score_cutoff=SAME)
    near = there[max(0, match.dest_start - 6):match.dest_end + 6] if match else ""
    if match is None or not (_figures(words) <= _figures(near) or _figures(_joined(words)) <= _figures(_joined(near))):
        return None
    return match.dest_start, match.dest_end


def quoted(words: str, body: str) -> str | None:
    """The words, if the page really holds them, or nothing."""
    return words if _found(words, body) is not None else None


def _sentences(body: str) -> list[str]:
    """A table row or a sentence at a time. A dot inside a figure, a clause number or a short form ends no sentence."""
    out: list[str] = []
    for line in body.split("\n"):
        out += [line] if line.startswith("|") else re.split(r"(?<=[^\W\d_]{3}[.;।])\s+|(?<=\bm\.)\s+(?=[A-Z])|(?<=\d\.)\s+(?=[A-Z][a-z])|(?<=।)\s+|(?<=[.;])\s+(?=\([a-z]{1,4}\)\s+[A-Z])|(?<=[.;])\s+(?=\d{1,2}(?:\.\d{1,2})+\.?\s+[A-Z\u0900-\u097f])", line)
    whole: list[str] = []
    for part in out:  # "2." alone is the number of the sentence behind it
        if whole and re.fullmatch(r"\W*(?:notes?\W+|टिप्पणी\W+)?(?:\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})\)?\.?)?\s*", whole[-1], re.I) and whole[-1].strip() and not part.startswith("|"):
            whole[-1] = f"{whole[-1].strip()} {part}"
        else:
            whole.append(part)
    return [s for s in whole if s.strip()]


def pieces(words: str) -> list[str]:
    """A sentence and one line of the list under it are quoted as two pieces with "..." between them."""
    return [piece for piece in re.split(r"\s*(?:\.{3,}|…)\s*", words) if len(_plain(piece)) >= 4] or [words]


def _row_of(words: str, body: str) -> str | None:
    """The real row for a row that was copied with the cells of the row above filled in. Only when exactly one row fits."""
    asked = [cell for cell in map(_plain, words.split("|")) if cell]
    if len(asked) < 3 or "\n" in words.strip() or _found(words, body) is not None:
        return None
    fits = []
    for line, cells in filled_rows(body):
        there = [cell for cell in map(_plain, cells) if cell]
        if any(there[n:n + len(asked)] == asked for n in range(len(there) - len(asked) + 1)):
            fits.append(line)
    return fits[0] if len(fits) == 1 else None


def _rows_only(words: str, source: Hit) -> str:
    """Title, column names and one row further down, copied as one text: every line stands on the page, but not one below the other.
    The rows alone are the proof then. Nothing changes when a single line does not stand there."""
    lines = [line.strip() for line in words.split("\n") if _plain(line)]
    if len(lines) < 2 or not any(line.startswith("|") for line in lines) or _found(words, source.body) is not None:
        return words
    top = [_plain(line) for line in [source.heading, *source.body.split("\n|", 1)[0].split("\n"), *table_top(source.body).split("\n")] if _plain(line)]
    rows = [line for line in lines if not any(_plain(line) in one for one in top)]
    return " ... ".join(rows) if rows and all(line.startswith("|") and (_found(line, source.body) is not None or _row_of(line, source.body)) for line in rows) else words


def from_body(words: str, source: Hit) -> str:
    """The quoted words as they stand on the page. The heading is shown above a passage and often copied with it, but it is no part of its text;
    and who reads a table fills an empty cell with the name in the row above."""
    words = _rows_only(words, source)
    words = " ... ".join(_row_of(piece, source.body) or piece for piece in pieces(words)) if "|" in words else words
    heads = [_plain(line) for line in source.heading.split("\n") if line.strip()]
    kept = [line for line in words.split("\n") if _found(line, source.body) is not None or not any(_plain(line) and _plain(line) in head for head in heads)]
    return "\n".join(kept) if any(line.strip() for line in kept) else words


def whole(words: str, body: str) -> str:
    """The sentences or rows of the page that the words come from, as the page has them."""
    return " ... ".join(" ".join(_lines(piece, body))[:900] or piece for piece in pieces(words))


def _row(words: str, body: str) -> str:
    """The full table row, when the words are a part of exactly one row; else the words themselves."""
    taken = _lines(words, body)
    return taken[0] if len(taken) == 1 and taken[0].startswith("|") else words


def _lines(words: str, body: str) -> list[str]:
    at = _found(words, body)
    if at is None:
        return []
    taken, place = [], 0
    there = _plain(body)
    for sentence in _sentences(body):
        plain = _plain(sentence)
        start = there.find(plain, place)
        if start < 0 or not plain:
            continue
        place = start + len(plain)
        if start < at[1] and place > at[0]:
            taken.append(sentence.strip())
    return taken


def around(words: str, body: str) -> str:
    """The sentences or rows that hold the words, marked, with the lines near them: they tell what a row or a point of a list belongs to."""
    return "\n...\n".join(_around(piece, body) for piece in pieces(words))


def _around(words: str, body: str, before: int = 700, after: int = 300) -> str:
    lines, at = _sentences(body), _found(words, body)
    if at is None:
        return f">> {words}"
    there, place, first, last = _plain(body), 0, None, 0
    for n, line in enumerate(lines):
        plain = _plain(line)
        start = there.find(plain, place)
        if start < 0 or not plain:
            continue
        place = start + len(plain)
        if start < at[1] and place > at[0]:
            first, last = n if first is None else first, n
    if first is None:
        return f">> {words}"
    start, end = first, last
    while start > 0 and before - len(lines[start - 1]) > 0:
        start, before = start - 1, before - len(lines[start - 1])
    while end + 1 < len(lines) and after - len(lines[end + 1]) > 0:
        end, after = end + 1, after - len(lines[end + 1])
    return "\n".join(f">> {line.strip()}" if first <= n <= last else line.strip() for n, line in enumerate(lines[start:end + 1], start))


def nots(text: str) -> int:
    return len(NOT.findall(text))


def misprinted(text: str, words: str, source: Hit) -> bool:
    """The point speaks of metres where the heading of the page says mm."""
    row = _row(words, source.body)
    columns = column_units(row, table_top(source.body)) if row.strip().startswith("|") else {}
    return any("m" in units and columns.get(figure) == {"mm", "m"} for figure, units in units_of(text).items())


def _wrong_unit(text: str, words: str, source: Hit, said: str) -> str:
    """A figure keeps its unit: 3 m on the page is never 3 ft in the answer."""
    there = units_of(words)
    row = _row(words, source.body)
    if row.strip().startswith("|"):
        columns = column_units(row, table_top(source.body))
        there = {figure: there.get(figure, set()) | columns.get(figure, set()) for figure in {*there, *columns}}
    asked = units_of(said)
    for figure, units in units_of(text).items():
        real = there.get(figure, set()) | asked.get(figure, set())
        if real and not units & real:
            return f"{figure} is in {' or '.join(sorted(real))}, not in {' or '.join(sorted(units))}"
    return ""


def _other_place(text: str, source: Hit, sources: Sequence[Hit]) -> str:
    """The name of another place in a point that is proven by this source."""
    own = source.of_place.lower()
    names = {hit.of_place for hit in sources if hit.of_place and hit.origin == "law"}
    return next((name for name in sorted(names) if own and name.lower() not in own and own not in name.lower() and name.lower() in text.lower()
                 and own not in text.lower()), "")


DECIDES = {"plot": "plot size", "road": "road width", "height": "height of the building"}
dropped_log = logging.getLogger("forge.answer.dropped")  # only turned on for practice questions


def _names(text: str, fits: Fit) -> bool:
    """Does the point itself say for which measure it counts ("200 to 300: 3 m")?"""
    return any(_figures(words) and _figures(words) <= _figures(text) for kind, words in fits.unsure if kind == fits.decides)


LONGEST = 400  # letters that the model may copy for one point (sources.ANSWER_FORM, plan.FINAL_FORM)
CONCLUDES = re.compile(r"\s*(?:so|therefore|thus|hence|that is|this means|which means|isliye|yaani|yani|matlab|toh?|इसलिए|इसलिये|अतः|अत:|यानी|यानि|मतलब|तो)[\s,:]", re.I)


def _to_its_end(words: str, source: Hit) -> str:
    """A long sentence of a law does not fit into the form and is cut off in the middle, often right before its figure. The page has the rest."""
    if len(words) < LONGEST - 10 or source.kind == "table" or "|" in words:
        return words
    full = whole(words, source.body)
    return full if len(full) > len(words) and all(_found(piece, source.body) is not None for piece in pieces(full)) else words


def _without(text: str, unproven: set[str], *, last: bool) -> str:
    """The text without the sentences whose figures nobody can show. "300 / 100 = 3 trees" is worked out by code later on (quick_sum), so such a conclusion may go at once;
    any other sentence only when the model has been asked again and still cannot show it."""
    lines = [line for line in re.split(r"(?<=[^\W\d_]{2}[.।!?])\s+|(?<=।)\s*|\n+", text) if line.strip()]
    kept = [line for line in lines if not (_figures(line) & unproven and (last or CONCLUDES.match(line)))]
    return " ".join(kept).strip() if len(kept) < len(lines) else text


def check(raw: Sequence[dict[str, Any]], sources: Sequence[Hit], question: str, case: Case | None = None, language: str = "en", *, last: bool = False) -> tuple[list[Part], list[str]]:
    """The parts that hold, and for the others what is wrong with them. case: what the person said about the building, when more is known than these words.
    last: the model has been asked again already, so a point is kept without the sentences that it cannot prove, as long as a proven figure is left in it."""
    good, wrong, facts = [], [], facts_of(question)
    case = case or case_of(question)
    for part in raw:
        text, words, number = part["text"].strip(), part["words"].strip(), part["source"]
        if not text:
            continue
        if not 1 <= number <= len(sources):
            wrong.append(f'"{text[:80]}": there is no source {number}.')
            continue
        source = _with_lead(words, _really_from(words, sources[number - 1], sources))
        words = from_body(words, source)
        strange = next((piece for piece in pieces(words) if quoted(piece, source.body) is None), None)
        if strange is not None:
            wrong.append(f'"{text[:80]}": the words "{strange[:80]}" do not stand in source {number}. Copy them exactly.')
            continue
        words = source.body if source.kind == "sum" else _to_its_end(words, source)  # the whole line of a sum is made by code
        problem = _untrue(text, words, source, sources, question, facts)
        if problem:
            wrong.append(f'"{text[:80]}": {problem}.')
            continue
        said, proof = _figures(POINTER.sub(" ", text)), _figures(words) | _words_as_figures(words)
        proof |= _figures(_joined(words)) if _joined(words) != words else set()
        backed = proof | _figures(meant(words, source.body)) | _figures(question) | (_figures(table_top(source.body)) | _of_heading(source) if source.kind == "table" else set()) | _year(source)
        missing = sorted(said - backed)
        if missing and source.kind == "sum":  # the model told the sum in its own words and got a figure wrong: the line that the code made is right
            text, said, missing = source.body, proof, []
        if missing:
            shorter = _without(text, set(missing), last=last)
            left = _figures(POINTER.sub(" ", shorter))
            if shorter and left & proof and left <= backed:
                text, said, missing = shorter, left, []
        if missing:
            wrong.append(f'"{text[:80]}": the figure {", ".join(missing)} is not in the words you copied. '
                         'Copy the whole passage that holds it, two places of the source joined with "...", or leave it out.')
            continue
        said -= _year(source)
        if said and proof and not said & proof:  # a figure from the question alone proves nothing
            wrong.append(f'"{text[:80]}": none of its figures is in the words you copied.')
            continue
        if source.look in DOUBTFUL:  # its values were taken out before the model saw it: only where it stands may be said
            text = say("text_broken" if source.look == BROKEN else "table_not_sure", language, page=source.page, paper=source.paper)
            good += [Part(text, words, source, shown=whole(words, source.body))] if all(part.text != text for part in good) else []
            continue
        shown = whole(words, source.body)
        proof = _row(words, source.body) if "|" in words else shown
        fits = fit(proof, source, case, sorted(said - _figures(question)))
        itself = says_itself(text, fits, proof, source, case) if fits.against else ""
        if fits.against and not itself:
            wrong.append(f'"{text[:80]}": {fits.against}. Take the rule that fits this person, or say that there is none.')
            continue
        good.append(Part(text, words, source, UNCLEAR.strip() in words or _unclear_nearby(words, source.body), shown=shown, undecided=DECIDES.get(fits.decides, "") if not ranges_in(text) and not _names(text, fits) else "",
                         only_if=fits.unsure + ((("other", fits.against),) if itself == "other" else ())))
    if wrong:
        dropped_log.debug("CODE question=%r %s words=%r", question, " ## ".join(wrong), [part["words"][:200] for part in raw])
    return good, wrong


def _with_lead(words: str, source: Hit) -> Hit:
    """The lines right above a table are shown to the model with the table, and often hold the rule itself: "mandatory for all plots of more than 115 square meters".
    When the copied words stand there, those lines are the source, and not the rows of the table under them."""
    def holds(body: str) -> bool:
        return all(quoted(piece, body) is not None for piece in pieces(words))

    if not source.lead or holds(source.body) or holds(from_body(words, source)) and source.kind == "sum":
        return source
    if holds(source.lead):
        return replace(source, body=source.lead, kind="clause", lead="", look=source.look if source.look == BROKEN else "")
    both = f"{source.lead}\n{source.body}"  # the sentence and a row of the table under it
    return replace(source, body=both, lead="") if "..." in words and holds(both) else source


def _really_from(words: str, named: Hit, sources: Sequence[Hit]) -> Hit:
    """The right words with the wrong number: when they stand in exactly one other source, that one is meant. All other checks then look there."""
    def holds(source: Hit) -> bool:
        there = _with_lead(words, source)
        return all(quoted(piece, there.body) is not None for piece in pieces(from_body(words, there)))

    if len(_plain(words)) < 15 or holds(named):
        return named
    others = [source for source in sources if source is not named and source.kind != "sum" and holds(source)]
    return others[0] if len(others) == 1 else named


LIMIT = re.compile(r"(?:[^\s.;:|]+\s+){0,2}\b(?:up\s?to|above|below|over|under|within|beyond|exceed(?:s|ing)?|(?:less|more|greater|higher|lower)\s+than|at\s+least)\s+"
                   r"(?!(?:section|rule|clause|regulation|chapter|part|table|schedule|act)\b)(?:[^\s.;:|\d]+\s+){0,2}(\d[\d,]*(?:\.\d+)?)(?:\s*[^\W\d]+\.?\d?){0,2}", re.I)


def limits_left_out(part: Part, told: str) -> list[str]:
    """Limits that stand in the copied sentence ("on plots up to 100 m2") while no figure of the whole answer, or of the question, speaks of them.
    Only for sentences: a row of a table is full of figures of other cases."""
    if "|" in part.words or part.source.kind == "sum":
        return []
    known = _figures(told)
    return [" ".join(limit.group(0).split()) for limit in LIMIT.finditer(part.words) if not _figures(limit.group(1)) <= known][:2]


def _untrue(text: str, words: str, source: Hit, sources: Sequence[Hit], said: str, facts: dict[str, float]) -> str:
    """What code can see is wrong although the words stand on the page."""
    if LINK.search(text):
        return "no links in an answer"
    if source.kind == "sum":
        return ""
    if SOURCE.search(text):
        return "write for the architect: say what the rule is, never speak of sources or their numbers"
    if any(at and nots(_plain(source.body)[at[0]:at[1]]) > nots(_plain(piece)) for piece in pieces(words) for at in [_found(piece, source.body)]):
        return "the page says not (or except) there, and you left it out. Copy the whole sentence"
    unit = _wrong_unit(text, words, source, said)
    if unit:
        return unit
    other = _other_place(text, source, sources)
    if other:
        return f"source {sources.index(source) + 1} is a rule of {source.of_place}, not of {other}"
    if misfit(_row(words, source.body), table_top(source.body), facts):
        return "this row of the table is for another plot size, road or height than the person has. Take the row that fits"
    return ""


def _year(source: Hit) -> set[str]:
    """The year in the name of the paper, or of its day: "the 2025 change says" needs no other proof."""
    return {figure for figure in _figures(f"{source.paper} {source.dated.year if source.dated else ''}") if re.fullmatch(r"(?:19|20)\d\d", figure)}


def _unclear_nearby(words: str, body: str) -> bool:
    """Was a figure in these words marked as unclear on the page, even if the model left the mark out?"""
    marked = {f for m in re.finditer(r"([\d.,]+)(?: or [^|\n]{1,40}?)?" + re.escape(UNCLEAR), body) for f in _figures(m.group(0))}
    return bool(marked & _figures(words)) and any(_plain(line) and fuzz.partial_ratio(_plain(words), _plain(line)) >= SAME
                                                  for line in body.split("\n") if UNCLEAR in line)

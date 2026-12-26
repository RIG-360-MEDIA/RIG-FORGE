"""The sentences around the proven points: where they come from, what the reader must know about the pages, what is still open."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import replace

from ..search.found import Draft, Hit
from ..search.looked import PARTLY
from ..search.shelf import Paper
from .check import Part, _figures, limits_left_out, misprinted
from .clash import Clash
from .fits import HIGH, LOW
from .measures import facts_of, plot_from_sides
from .place import Place
from .uses import for_uses, uses_in
from .words import calculated, condition, say

WARNING = "; warning: "  # how the library marks a note on a paper (law/0018)
MAYBE_SHOWN = 2  # papers that are named as "may change this rule"
TABLES = 2  # tables that are named as not checked
TITLES = 5  # papers that are named when nothing was found
OFFICE_STATES = {"older copy": "older_copy", "draft": "office_draft"}


def about(parts: Sequence[Part], hits: Sequence[Hit], language: str, asked: str = "") -> list[str]:
    """What the reader must know about the pages used, whether the model said it or not."""
    pages = [page for part in parts for page in (part.based_on or (part.source,))]  # under a sum stand the pages of its figures
    by_piece, used = {hit.piece: hit for hit in hits}, {page.piece for page in pages}
    lines = [say("unclear", language, page=part.source.page) for part in parts if part.unclear]
    unchecked = {(_name(page), page.page): page for page in pages if page.kind == "table" and page.origin == "law" and not page.look}
    lines += [say("table_unchecked", language, paper=paper, page=number) for paper, number in list(unchecked)[:TABLES]]
    partly = {(_name(page), page.page): page for page in pages if page.look == PARTLY}
    lines += [say("table_partly", language, paper=paper, page=number) for paper, number in list(partly)[:TABLES]]
    told = " ".join([asked, *(part.text for part in parts)])
    alone = all(part.only_for for part in parts if part.source.origin == "law")
    lines += [say("special" if alone else "special_too", language, page=part.source.page, words=part.only_for.rstrip(". ")) for part in parts if part.only_for]
    lines += [say("limit", language, page=part.source.page, words=limit) for part in parts for limit in limits_left_out(part, told)]
    lines += [say("misprint", language, page=part.source.page) for part in parts if misprinted(part.text, part.words, part.source)]
    if any(part.unlooked for part in parts):
        lines.insert(0, say("not_looked_twice", language))
    if for_another(parts)[0] == "other":
        lines.insert(0, say("other_case", language))
    if parts and all(part.case_left for part in parts):
        lines += [say("general_only", language, words=case) for case in dict.fromkeys(part.case_left.rstrip(". ") for part in parts)]
    sure = {change for hit in hits for change in hit.changes}
    older = {one.file: hit for hit in reversed(hits) for one in hit.maybe_changed_by}  # the best found rule that such a paper may change
    later: dict[str, dict[str, set[int]]] = {"changed_by": {}, "changed_seen": {}}
    for page in pages:
        lines += [say("unseen_change", language, page=page.page)] if page.unseen_change else []
        lines += [say("maybe_changed", language, page=page.page, paper=_name(one), at=one.page) for one in page.maybe_changed_by[:MAYBE_SHOWN]]
        lines += unplaced_lines(page, language)
        if page.code == "change" and page.file in older and page.piece not in sure:  # its figure is told as the one of today: the reader must be able to compare both pages
            old = older[page.file]
            lines.append(say("maybe_new", language, page=page.page, paper=_name(page), old=_name(old), at=old.page))
        kind = "changed_seen" if any(part.change_seen and part.source is page for part in parts) else "changed_by"
        for change in page.changes:
            if change not in used and change in by_piece:
                later[kind].setdefault(_name(by_piece[change]), set()).add(by_piece[change].page)
        if "not sorted for sure" in page.words:  # the database holds another paper of this law and could not place it
            lines.append(say("maybe_newer", language, paper=_name(page)))
        if WARNING in page.words:  # what was written down about the paper itself, for example that a court has stopped a part of it
            lines.append(say("warned", language, paper=_name(page), words=page.words.split(WARNING, 1)[1].strip()))
        if page.only_in:
            lines.append(say("only_in", language, page=page.page, name=page.only_in))
        if page.state in OFFICE_STATES:
            lines.append(say(OFFICE_STATES[page.state], language, paper=_name(page)))
    later["changed_seen"] = {paper: numbers for paper, numbers in later["changed_seen"].items() if paper not in later["changed_by"]}
    changes = [say(kind, language, papers=_papers(papers, language)) for kind, papers in later.items() if papers]
    return list(dict.fromkeys([*changes, *lines]))


def unplaced_lines(page: Hit, language: str) -> list[str]:
    """One sentence for the newest papers that change this law at a place nobody could find, and how many more there are."""
    told = {one.file for one in page.maybe_changed_by[:MAYBE_SHOWN]}
    papers = [one for one in page.unplaced if one.file not in told]
    if not papers:
        return []
    named = "; ".join(say("page_of", language, paper=_name(one), pages=one.page) for one in papers[:MAYBE_SHOWN])
    more = say("unplaced_more", language, count=len(papers) - MAYBE_SHOWN) if len(papers) > MAYBE_SHOWN else ""
    return [say("unplaced", language, paper=_name(page), papers=named + more)]


def clash_lines(found: Sequence[Clash], language: str) -> list[str]:
    """Both papers side by side, with their pages, and which one is newer."""
    lines = []
    for one in found:
        newer = max((one.ours, one.other), key=lambda hit: hit.dated) if one.ours.dated and one.other.dated and one.ours.dated != one.other.dated else None
        lines.append(say("clash", language, one=_name(one.ours), first=one.ours.page, words=_cut(one.our_words), two=_name(one.other), second=one.other.page, others=_cut(one.words),
                         newer=say("clash_newer", language, paper=_name(newer)) if newer else ""))
    return lines


def _cut(words: str, longest: int = 260) -> str:
    words = " ".join(words.split()).rstrip(".।")
    return words if len(words) <= longest else words[:longest].rsplit(" ", 1)[0] + " …"


def holdings(place: Place, papers: Sequence[Paper], language: str) -> str:
    """What was looked through and what we do not have: "not found" alone sounds as if there were no rule."""
    lines = [say("town_not_held", language, name=place.not_held)] if place.not_held else []
    counted = list(dict.fromkeys(f"{paper.title} ({paper.dated.year})" if paper.dated and str(paper.dated.year) not in paper.title else paper.title for paper in papers if paper.counts))
    if not counted:
        return " ".join([*lines, say("held_none", language, place=place.name)])
    more = [say("held_more", language, count=len(counted) - TITLES)] if len(counted) > TITLES else []
    return " ".join([*lines, say("held_papers", language, place=place.name, count=len(counted), papers="; ".join([*counted[:TITLES], *more]))])


def _papers(papers: Mapping[str, set[int]], language: str) -> str:
    """All of them in one line, the newest last. The name that several changes of one law share is said once."""
    told, law = [], None
    for paper, numbers in sorted(papers.items()):
        title, cut, change = paper.partition(": ")
        told.append(say("page_of", language, paper=change if cut and title == law else paper, pages=", ".join(map(str, sorted(numbers)))))
        law = title if cut else None
    return "; ".join(told)


def _short(short: str, below: str) -> str:
    """The direct reply, unless the points below say it in the same words."""
    said = " ".join(below.lower().split())
    return "" if all(" ".join(sentence.lower().split()) in said for sentence in re.split(r"(?<=[^\d][.।])\s+", short.strip())) else short


def _name(paper: Hit | Draft) -> str:
    title = (paper.paper if isinstance(paper, Hit) else paper.title).replace(": change of None", ": a change, day not known")
    day = str(paper.dated or getattr(paper, "year", "") or "")  # a paper that prints only a year is shown with the year
    return f"{title} ({day})" if day and day not in title else title


def _with_places(parts: Sequence[Part]) -> list[Part]:
    """When rules of several places stand side by side, the code names the place of each, never the model alone."""
    places = {part.source.of_place for part in parts if part.source.origin == "law" and part.source.of_place}
    if len(places) < 2:
        return list(parts)
    return [replace(part, text=f"{part.source.of_place}: {part.text}")
            if part.source.origin == "law" and part.source.of_place and part.source.of_place.lower() not in part.text.lower() else part for part in parts]


def said_so_far(question: str, full: str, earlier: Sequence[str]) -> str:
    """The person's words about this building. An earlier question about another size does not count any more:
    after "200 sq m" the question "and for 400 sq m?" is about 400, and the row for 400 is the right one."""
    now = facts_of(full)

    def another(text: str) -> bool:
        plot = plot_from_sides(text)
        before = {**facts_of(text), **({"plot": plot} if plot else {})}
        return any(what in now and abs(now[what] - value) > 0.01 * value for what, value in before.items())

    return " ".join(dict.fromkeys([question, *([full] if earlier else []), *(text for text in earlier if not another(text))]))


def _carried(question: str, full: str) -> str:
    """The measures of the talk before that are used again for this question, so that a wrong one is seen at once."""
    new = {what: value for what, value in facts_of(full).items() if facts_of(question).get(what) != value}
    return ", ".join(f"{value:g} {'sq m' if what == 'plot' else 'm'} ({what})" for what, value in new.items())


def _named_there(text: str, kind: str, words: str) -> bool:
    """Does the point itself speak of this condition?"""
    if kind in ("plot", "road", "height", "floors"):
        figures = _figures(words)
        return figures <= _figures(text) if figures else bool(HIGH.search(text) or LOW.search(text))
    rule, out = for_uses(words)
    return " ".join(words.lower().split()) in " ".join(text.lower().split()) or kind == "use" and bool((rule | out) & uses_in(text))


def with_cases(parts: Sequence[Part], language: str) -> list[Part]:
    """A figure that counts under a condition the person did not speak of never stands there bare: the condition stands in front of it."""
    out = []
    for part in parts:
        open_ = [(kind, words) for kind, words in part.only_if if kind != "other" and not _named_there(part.text, kind, words)]
        front = say("only_if", language, words=", ".join(dict.fromkeys(condition(kind, words, language) for kind, words in open_))) if open_ else ""
        out.append(replace(part, text=front + part.text) if front and not part.text.startswith(front) else part)
    return out


def for_another(parts: Sequence[Part]) -> tuple[str, str]:
    """Nothing here is the rule for this person: "special" with the name of the special case that code has seen, "other" when every point says itself that it is for somebody else."""
    law = [part for part in parts if part.source.origin == "law"]
    if not law or len(law) < sum(part.source.kind != "sum" for part in parts):
        return "", ""
    schemes = [next((words for kind, words in part.only_if if kind == "scheme"), "") for part in law]
    if all(schemes):
        return "special", ", ".join(dict.fromkeys(schemes))
    return ("other", "") if all(any(kind == "other" for kind, _ in part.only_if) for part in law) else ("", "")


def _grouped(parts: Sequence[Part], language: str) -> str:
    """One text. As soon as something does not come from the official papers, every group says where it comes from."""
    parts = sorted(parts, key=lambda part: part.unclear)  # a figure that is hard to read in the scan never stands before the clear ones
    parts = [replace(part, text=calculated(part.text, language)) if part.source.origin == "sum" else part for part in _with_places(with_cases(parts, language))]
    groups = {origin: [part.text for part in parts if part.source.origin == origin] for origin in ("law", "project", "office", "sum")}
    if not groups["project"] and not groups["office"]:
        return "\n".join(dict.fromkeys(part.text for part in parts))
    return "\n\n".join("\n".join([say(f"from_{origin}", language), *dict.fromkeys(texts)]) for origin, texts in groups.items() if texts)


def beside_lines(parts: Sequence[Part], language: str) -> str:
    """The provisos, exceptions and bans that stand with the rule, in the words of the page."""
    lines = [f"“{words}” ({say('page_short', language, page=page)})" for words, page in dict.fromkeys(line for part in parts for line in part.beside)]
    return "\n".join([say("beside", language), *lines]) if lines else ""


def _still_open(open_: Sequence[str], language: str) -> str:
    return say("open", language, things="; ".join(open_)) if open_ else ""


def _note(place: Place | None, files: Sequence[Hit], language: str) -> str:
    return say("note", language) if place is not None or not files else say("note_office", language)


def _not_found(place: Place | None, office: bool, language: str) -> str:
    if place is None:
        return say("not_found_office", language)
    return say("not_found_both" if office else "not_found", language, place=place.name)

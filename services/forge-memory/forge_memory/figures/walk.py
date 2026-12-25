"""The walk through a checked table, cell by cell. The labels say what a row and a column mean; every figure, every range and every word of an entry is copied from the cells here."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal

from ..answer.fits import EXCEPTED
from .amount import Amount, amount_of, bare_values
from .case import RANGES, Known, choices_of, of_cell, of_surroundings, of_words, told_for_whom
from .cells import BLANK, TWO_NUMBERS, Gap, Read, Table
from .doubt import could_be_for, may_be, subjects_in
from .entry import Entry
from .labels import BY_COLUMN, BY_ROW, CASES, MADE_FOR, NOTHING, OTHER_CASE, RULE, Labels
from .steps import Step, follow_on, in_base, settled, step_of
from .subjects import ANY, COVER, COVER_WORDS, EXTRA, FAR, FAR_WORDS, GAP, GAPS, HEIGHT, HEIGHT_WORDS, MEANS, NOT_THE_RULE, OTHER_THING, PARKING_WORDS, SUBJECTS, against_direction, backed

SERIAL = re.compile(r"^\W*(?:s\.?\s*(?:l\.?\s*)?no|sr|sl|क्र|क्रम)\b|^\W*$", re.I)
CASE_HEADS = {"plot": re.compile(r"plot|site|भूख|प्लॉट", re.I), "road": re.compile(r"road|street|right\s+of\s+way|\brow\b|सड़क|सड़क|मार्ग", re.I),
              "height": re.compile(r"height|high|ऊँचाई|ऊंचाई|उंचाई", re.I), "floors": re.compile(r"stor(?:e?y|ies|eys)|floors?|मंज़?िल", re.I),
              "width": re.compile(r"width|frontage|wide|चौड़ाई", re.I), "depth": re.compile(r"depth|deep|गहराई", re.I)}


@dataclass(frozen=True)
class _Walk:
    table: Table
    labels: Labels
    meant: tuple[tuple[str, ...], ...]
    whole: Known  # what holds for the entire table
    columns: Mapping[int, dict[int, Step | None]]  # column with steps -> row -> step in sq m or m
    problems: Mapping[int, str]  # column with a case -> why it can not be used
    gaps: list[Gap] = field(default_factory=list)
    empty: list[Entry] = field(default_factory=list)


def walk(table: Table, labels: Labels) -> Read:
    """Every entry of the table, ready or with its reasons, and the places that gave none."""
    wanted = [(c, one) for c, one in enumerate(labels.columns) if one.holds in MEANS or one.holds == BY_ROW]
    if labels.about != RULE:
        return Read([], _passed_over(table, range(table.width), "the model took the table for something else"))
    if not wanted:
        heads = "\n".join(map(table.top, range(table.width)))
        return Read([], [Gap(table.piece, "no column or row was seen as one of the wanted figures", about=subjects_in(f"{table.around}\n{heads}"))] if ANY.search(f"{table.around}\n{heads}") else [])
    whole = of_surroundings(Known(), table.title, table.only_for, f"{table.lead}\n{table.intro}" if table.intro else table.lead, table.heading, table.paper)
    whole = whole.but("made for one scheme, area or group of people only") if labels.made_for == MADE_FOR[2] else whole
    whole = whole.but(*_overlooked(table, labels))
    columns, problems = _case_columns(table, labels)
    this = _Walk(table, labels, table.meant(), whole, columns, problems)
    entries: list[Entry] = []
    above = table.above
    for r in table.body:
        name = table.names_rows(r)
        if name:  # "A. Homes" over the whole width: it names the rows under it
            above = name
            continue
        for c, one in wanted:
            means = labels.rows.get(r, BY_COLUMN) if one.holds == BY_ROW else one.holds
            if means in MEANS:
                entries += _cell(this, r, c, means, above)
    left = _passed_over(table, [c for c, one in enumerate(labels.columns) if one.holds == NOTHING], "the model saw no wanted figure in this column")
    left += [Gap(table.piece, "the model saw no wanted figure in this row", r, about=subjects_in(words, heading=True)) for r in table.body if any(one.holds == BY_ROW for one in labels.columns)
             and labels.rows.get(r) == NOTHING and _speaks(words := next((cell for cell in table.rows[r] if not BLANK.fullmatch(cell)), "")) and re.search(r"\d", " ".join(table.rows[r][1:]))]
    return Read(entries, [*this.gaps, *left], this.empty)


def _speaks(words: str) -> bool:
    return bool(ANY.search(words)) and not NOT_THE_RULE.search(words) and not OTHER_THING.search(words)


def _passed_over(table: Table, columns: Iterable[int], why: str) -> list[Gap]:
    """The page is the second reader: a heading that names a wanted figure over a column of figures is not dropped without a word."""
    out = []
    for c in columns:
        near = (table.heading_lines(c) or [""])[-1]
        words = near if ANY.search(near) else table.top(c)
        if _speaks(words) and not NOT_THE_RULE.search(table.title) and any(re.search(r"\d", table.rows[r][c]) for r in table.body if not table.names_rows(r)):
            out.append(Gap(table.piece, why, col=c, about=subjects_in(words, heading=True)))
    return out


def last_name(table: Table) -> str:
    """The group that is still open at the end of this part of a table."""
    return next((name for r in reversed(table.body) if (name := table.names_rows(r))), table.above)


def _case_columns(table: Table, labels: Labels) -> tuple[dict[int, dict[int, Step | None]], dict[int, str]]:
    """All ranges of a column are read together, because "up to 10", "up to 15" only mean something one after the other."""
    out: dict[int, dict[int, Step | None]] = {}
    problems: dict[int, str] = {}
    pairs = _two_columns(table, labels)
    rows, meant = [r for r in table.body if not table.names_rows(r)], table.meant()
    for c, one in enumerate(labels.columns):
        kind = CASES.get(one.holds, "")
        if kind not in RANGES:
            continue
        heading = f"{table.top(c)} {table.unit} {table.title}" if not table.heading_lines(c) else f"{table.top(c)} {table.unit}"
        if not CASE_HEADS[kind].search(f"{table.top(c)} {table.title}") and not any(CASE_HEADS[kind].search(meant[r][c]) for r in rows):
            problems[c] = "no word on the page backs the name of its case"
        if c in pairs.values():
            continue
        cue = table.heading_lines(c)[-1] if table.heading_lines(c) else ""
        raw: list[Step | None] = []
        for r in rows:
            other = next((d for d, e in pairs.items() if d == c), None)
            text = f"above {meant[r][c]} up to {meant[r][pairs[c]]}" if other is not None else meant[r][c]
            raw.append(step_of(text, cue))
        out[c] = {}
        for start, end in _stretches(table, rows, c, labels):
            for r, step in zip(rows[start:end], _spread(table, rows[start:end], c, raw[start:end]), strict=True):
                based, why = in_base(step, kind, heading) if step else (None, "")
                out[c][r] = based
                if why:
                    problems[c] = why
    return out, problems


def _spread(table: Table, rows: Sequence[int], c: int, steps: Sequence[Step | None]) -> list[Step | None]:
    """One merged cell over several rows is one step, not several."""
    firsts = [n for n, r in enumerate(rows) if n == 0 or table.group[r][c] != table.group[rows[n - 1]][c]]
    read = iter(follow_on([steps[n] for n in firsts]))
    out: list[Step | None] = []
    for n in range(len(rows)):
        out.append(next(read) if n in firsts else out[-1])
    return out


def _stretches(table: Table, rows: Sequence[int], c: int, labels: Labels) -> list[tuple[int, int]]:
    """The steps begin again under every heading row and with every new value of the cases to the left: "9 m road: up to 100, 100 to 200; 12 m road: up to 100 ..."."""
    left = [d for d, one in enumerate(labels.columns) if d < c and (one.holds in CASES or one.holds == OTHER_CASE)]
    cuts = [0] + [n for n in range(1, len(rows)) if rows[n] - rows[n - 1] > 1 or any(table.rows[rows[n]][d] != table.rows[rows[n - 1]][d] for d in left)] + [len(rows)]
    return [(a, b) for a, b in zip(cuts, cuts[1:], strict=False) if a < b]


def _two_columns(table: Table, labels: Labels) -> dict[int, int]:
    """ "Height of building: above | up to" in two columns side by side is one step."""
    out = {}
    for c in range(table.width - 1):
        one, two = labels.columns[c], labels.columns[c + 1]
        a, b = (table.heading_lines(d)[-1:] or [""] for d in (c, c + 1))
        if one.holds == two.holds and CASES.get(one.holds) in RANGES and re.fullmatch(r"\W*(?:above|from|more than|से अधिक|से)\W*", a[0], re.I) and re.fullmatch(r"\W*(?:up\s?to|to|तक)\W*", b[0], re.I):
            out[c] = c + 1
    return out


def _overlooked(table: Table, labels: Labels) -> list[str]:
    """A column with cases that the model did not name would make every row a rule for everybody."""
    out = []
    for c, one in enumerate(labels.columns):
        if one.holds in CASES or one.holds in MEANS or one.holds == BY_ROW or SERIAL.search(table.top(c)):
            continue
        if one.holds == OTHER_CASE:
            out.append("a case that no program can hold against a question")
        elif any(words.search(table.top(c)) for kind, words in CASE_HEADS.items() if kind in ("plot", "road", "height")) and sum(step_of(table.rows[r][c]) is not None for r in table.body) * 2 > len(table.body):
            out.append(f"a column with cases was not named: {table.top(c)[:60]}")
    return out


def _case_of_row(this: _Walk, r: int, above: str) -> Known:
    known = Known()
    if above:
        known = of_words(known, above, near=True, title=True) if not _is_number(above) else known
    for c, one in enumerate(this.labels.columns):
        if one.holds not in CASES:
            if SERIAL.search(this.table.top(c)) and TWO_NUMBERS.fullmatch(this.table.rows[r][c]):
                known = known.but("two rows stand in one")
            continue
        if c - 1 in _two_columns(this.table, this.labels):
            continue
        kind, text = CASES[one.holds], this.meant[r][c]
        if BLANK.fullmatch(text):
            known = known.but("the cell with its case is empty")
            continue
        known = of_cell(known, kind, text, this.table.top(c), this.columns.get(c, {}).get(r))
        known = known.but(this.problems.get(c, ""), "the model gave its case two names" if c in this.labels.unsure else "")
    return known


def _is_number(text: str) -> bool:
    return not re.search(r"[^\W\d_]{2}", text)


def _case_of_column(this: _Walk, c: int) -> Known:
    """ "Plots above 500 sq m" or "Commercial" as the heading of a column with figures."""
    known, one, lines = Known(), this.labels.columns[c], this.table.heading_lines(c)
    if one.made_for == OTHER_CASE:
        return known.but("a case that no program can hold against a question")
    kind = CASES.get(one.made_for, "")
    if not kind:
        # what the heading says counts even when the model saw nothing in it
        hidden = [line for line in lines if (step := step_of(line)) and step.unit and not ANY.search(line)]
        return known.but("its heading names a case that was not named") if hidden else known
    if kind not in RANGES:
        return of_cell(known, kind, " / ".join(line for line in lines if not ANY.search(line)) or " / ".join(lines), "")
    line = next((line for line in reversed(lines) if step_of(line)), "")
    top = this.table.top(c)
    if not line or not CASE_HEADS[kind].search(f"{top} {this.table.title}"):
        return known.but(f"its case is not understood: {kind}")
    beside = [d for d in range(this.table.width) if this.labels.columns[d].made_for == one.made_for and this.table.heading_lines(d)[:-1] == lines[:-1]]
    chain = follow_on([step_of(next((x for x in reversed(this.table.heading_lines(d)) if step_of(x)), "")) for d in beside])
    based, why = in_base(chain[beside.index(c)], kind, f"{top} {this.table.unit}")
    return of_cell(known, kind, line, top, based).but(why)


def _join(row: Known, column: Known, whole: Known) -> Known:
    """Row and column first; the title fills in what they leave open and narrows a range they name."""
    known = replace(row, uses=row.uses or column.uses, out=row.out or column.out, zone=row.zone or column.zone or whole.zone, old_new=row.old_new or column.old_new or whole.old_new)
    if row.uses and column.uses and row.uses != column.uses:
        known = known.but("row and column name two different uses")
    if not known.uses and not known.out:
        known = replace(known, uses=whole.uses, out=whole.out)
    for one in (column, whole):
        for what, step in one.steps.items():
            known = known.with_step(what, step)
        known = known.but(*one.why)
    return told_for_whom(replace(known, everybody=row.everybody or column.everybody or whole.everybody))


def _cell(this: _Walk, r: int, c: int, means: str, above: str) -> list[Entry]:
    table, types, kind = this.table, *MEANS[means]
    cell = this.meant[r][c]
    first = next((table.rows[r][d] for d in range(table.width) if d != c and re.search(r"[^\W\d_]{3}", table.rows[r][d])), "") if this.labels.columns[c].holds == BY_ROW else ""
    near = first or (table.heading_lines(c) or [""])[-1]
    lines = [first, *reversed(table.heading_lines(c)), table.unit, table.title]
    column = bare_values(this.meant[x][c] for x in table.body) if not first else bare_values(this.meant[r][d] for d, one in enumerate(this.labels.columns) if one.holds == BY_ROW)
    known = _join(_case_of_row(this, r, above), _case_of_column(this, c), this.whole)
    full = near if ANY.search(near) else f"{near} / {table.top(c)}"
    full = re.sub(r"\bexisting\b|\bproposed\b|विद्यमान|प्रस्तावित", " ", full, flags=re.I) if known.old_new else full  # there it names the case
    out: list[Entry] = []
    for type_id in types:
        got = amount_of(cell, type_id, [line for line in lines if line], column)
        blank = Entry(type_id, Decimal(0), "", "", SUBJECTS[type_id].direction, table.piece, r, c, dict(known.steps), chain=table.chain or table.piece)
        if not isinstance(got, Amount):
            this.empty.extend(replace(blank, choices={**choice, **({"kind": kind} if kind else {})}) for choice in choices_of(known))
            if got.why:
                why = [*known.why, backed(means, full, f"{table.top(c)}\n{first}\n{table.around}")]
                this.gaps.append(Gap(table.piece, got.why, r, c, type_id, " ".join(cell.split())[:300], may_be(type_id, why, full), tuple(could_be_for(known.steps, one, why) for one in choices_of(known))))
            continue
        why = [*got.why, *known.why, backed(means, full, f"{table.top(c)}\n{first}\n{table.around}"), "the model gave this column two names" if c in this.labels.unsure else "",
               "one cell stands for several different figures" if _several(this, r, c, means) else "",
               "the heading says the opposite: least for greatest" if against_direction(type_id, f"{full} {cell}") or (_words_for(type_id).search(table.title) and against_direction(type_id, table.title)) else "",
               "bought or extra floor area is spoken of" if kind == "basic" and EXTRA.search(f"{table.title} {table.only_for}") else "",
               "its title speaks of another thing than the rule itself" if NOT_THE_RULE.search(f"{table.title} {table.only_for}") else "",
               "a remark in its row speaks of this figure" if _remarked(this, r, c, type_id) else "",
               "an exception stands beside it" if EXCEPTED.search(f"{cell} {table.top(c)}") else "",
               "a note under the table speaks of this column" if _noted(table, type_id) else ""]
        base = replace(blank, num=got.num, unit=got.unit, printed=got.printed, row_words=" | ".join(" ".join(x.split()).replace("|", "/") for x in table.rows[r]),
                       col_words=table.top(c) if not first else f"{table.top(c)} / {' '.join(first.split())}", per=got.per, per_what=got.per_what)
        out += [replace(base, choices={**choice, **({"kind": kind} if kind else {})}).because(*why) for choice in choices_of(known)]
    return out


def _several(this: _Walk, r: int, c: int, means: str) -> bool:
    """One merged cell under "front" and "rear" may mean each of them or both together."""
    others = [d for d, one in enumerate(this.labels.columns) if d != c and one.holds in MEANS and one.holds != means]
    return any(this.table.one_cell(r, [c, d]) for d in others)


def _noted(table: Table, type_id: str) -> bool:
    """A note that names this figure and a number changes the rule for some. "Note: FAR is worked out on the net plot" does not."""
    words = _words_for(type_id)
    return any(words.search(note) and re.search(r"\d", re.sub(r"^\W*(?:notes?\W*)?\d+[.)]", "", note, flags=re.I)) for note in table.notes)


def _words_for(type_id: str) -> re.Pattern[str]:
    return GAP if type_id in GAPS else {FAR: FAR_WORDS, COVER: COVER_WORDS, HEIGHT: HEIGHT_WORDS}.get(type_id, PARKING_WORDS)


def _remarked(this: _Walk, r: int, c: int, type_id: str) -> bool:
    """ "Remarks: up to 25 % of the FAR may be used for staff" beside the figure."""
    words = _words_for(type_id)
    return any(words.search(cell) and re.search(r"\d", cell) for d, one in enumerate(this.labels.columns) if d != c and one.holds not in MEANS and one.holds not in CASES and one.holds != BY_ROW
               for cell in [this.meant[r][d]])


def ends_settled(entries: Sequence[Entry], empty: Sequence[Entry] = ()) -> list[Entry]:
    """The shared ends of the steps, settled over all rows and parts of one table that differ in nothing but this one step. empty: the rows without a figure have ends too."""
    out = [*entries, *empty]
    for what in RANGES:
        groups: dict[tuple[object, ...], list[int]] = {}
        for n, one in enumerate(out):
            if what in one.steps:
                rest = tuple(sorted((name, step.low, step.high) for name, step in one.steps.items() if name != what))
                groups.setdefault((one.type, one.chain, tuple(sorted(one.choices.items())), rest), []).append(n)
        for numbers in groups.values():
            for n, step in zip(numbers, settled([out[n].steps[what] for n in numbers]), strict=True):
                out[n] = replace(out[n], steps={**out[n].steps, what: step})
    return out[:len(entries)]

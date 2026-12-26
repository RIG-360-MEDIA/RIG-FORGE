"""Sums for an answer. The model picks a sum by its name and says where each figure stands; the code proves every figure and its unit, checks
that the page speaks of the right thing, and does the sum. A sum that has no name here goes out marked as the assistant's own."""

from __future__ import annotations

import ast
import calendar
import math
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from fractions import Fraction
from typing import Any

from ..read.numbers import UNCLEAR
from ..search.found import Hit
from .check import _figures, _row, _unclear_nearby, from_body, pieces, quoted, whole
from .fits import case_of, fit
from .floor_parts import RATIOS, ROLES, in_parts
from .measures import COUNTRY_UNITS, column_units, facts_of, misfit, table_top, titles_of, units_of

Dims = tuple[tuple[str, int], ...]
FREE = {1, 2}  # figures a formula may hold by itself: "both sides", "one more"
_AREA, _LONG = (("m", 2),), (("m", 1),)
UNITS: dict[str, tuple[Fraction, Dims]] = {
    "": (Fraction(1), ()), "number": (Fraction(1), ()), "percent": (Fraction(1, 100), ()),
    "m": (Fraction(1), _LONG), "cm": (Fraction(1, 100), _LONG), "mm": (Fraction(1, 1000), _LONG), "ft": (Fraction("0.3048"), _LONG),
    "sqm": (Fraction(1), _AREA), "sqft": (Fraction("0.09290304"), _AREA), "gaj": (Fraction("0.83612736"), _AREA),
    "acre": (Fraction("4046.8564224"), _AREA), "hectare": (Fraction(10000), _AREA), "cum": (Fraction(1), (("m", 3),)),
    "rs": (Fraction(1), (("rs", 1),)), "rs per sqm": (Fraction(1), (("m", -2), ("rs", 1))),
    "rs per sqft": (1 / Fraction("0.09290304"), (("m", -2), ("rs", 1))),
    "day": (Fraction(1), (("day", 1),)), "month": (Fraction(1), (("month", 1),)), "year": (Fraction(12), (("month", 1),)),
}
UNIT_NAMES = [name for name in UNITS if name] + ["date"]
SHOWN = {(): "", _LONG: "m", _AREA: "sqm", (("m", 3),): "cum", (("rs", 1),): "rs", (("m", -2), ("rs", 1)): "rs per sqm", (("day", 1),): "day",
         (("month", 1),): "month"}
SIGNS = {ast.Add: "+", ast.Sub: "−", ast.Mult: "×", ast.Div: "÷"}
COMPARE = {ast.GtE: ("≥", lambda a, b: a >= b), ast.LtE: ("≤", lambda a, b: a <= b), ast.Gt: (">", lambda a, b: a > b), ast.Lt: ("<", lambda a, b: a < b)}
CALLS = {"min": min, "max": max, "ceil": math.ceil, "floor": math.floor}


@dataclass(frozen=True)
class Kind:
    """formula: the roles stand for the inputs; "takes" is the sum of all inputs with that role. rule: roles that only an official paper can give."""

    formula: str
    unit: str = ""
    rule: tuple[str, ...] = ()
    speaks: tuple[str, re.Pattern[str], str] | None = None  # a role, words its page must hold, and what they mean


MONEY = re.compile(r"\bfees?\b|\bcharges?\b|\bfines?\b|penalt|\brs\b|rupee|₹|शुल्क|फीस|फ़ीस|जुर्माना|रुपय|रु०", re.I)
RATIO_WORDS = re.compile(r"floor\s*(?:area|space)\s*(?:ratio|index)|\bf\W{0,2}a\W{0,2}r\b|\bf\W{0,2}s\W{0,2}i\b|एफ\W{0,2}\s?ए\W{0,2}\s?आर|एफ\W{0,2}\s?एस\W{0,2}\s?आई|तल\s*क्षेत्र", re.I)
COVER_WORDS = re.compile(r"cover|आच्छाद|आवरण", re.I)
LEAST = re.compile(r"not\s+be\s+less|not\s+less|minimum|at\s*least|\bmin\b|not\s+be\s+(?:narrower|smaller|lower)|न्यूनतम|कम\s*से\s*कम|से\s*कम\s*न", re.I)
MOST = re.compile(r"not\s+(?:be\s+)?(?:more|exceed|higher|greater)|not\s+be\s+exceed|maximum|at\s*most|up\s?to|\bmax\b|permissible|अधिकतम|से\s*अधिक\s*न", re.I)
KINDS: dict[str, Kind] = {
    "floor_area": Kind("plot * ratio", "sqm", ("ratio",), ("ratio", RATIO_WORDS, "floor area ratio")),
    "floor_parts": Kind("", "sqm", RATIOS),  # floor_parts.py: a part for what the plot has by itself, and one for each extra
    "ground_cover": Kind("plot * share", "sqm", ("share",), ("share", COVER_WORDS, "ground cover")),
    "left_after": Kind("whole - takes"),
    "buildable": Kind("(width - left - right) * (depth - front - back)", "sqm", ("left", "right", "front", "back")),
    "is_enough": Kind("kept >= least", "", ("least",), ("least", LEAST, "a least measure")),
    "is_within": Kind("kept <= most", "", ("most",), ("most", MOST, "a highest measure")),
    "how_many": Kind("ceil(amount / per)", "", ("per",)),
    "difference": Kind("a - b"),
    "total": Kind("takes"),
    "share_of": Kind("part / whole", "percent"),
    "fee": Kind("amount * rate", "rs", ("rate",)),
    "last_day": Kind("start + period", "", ("period",)),
    "change_unit": Kind("value"),
    "own": Kind(""),
}
PER = {  # how long a rate counts, as its page says it, in months
    12: re.compile(r"per\s*(?:year|annum)|annual|yearly|(?:a|each|every)\s+year|प्रति\s*वर्ष|वार्षिक|सालाना", re.I),
    1: re.compile(r"per\s*month|monthly|(?:a|each|every)\s+month|प्रति\s*माह|मासिक", re.I),
}
MONTHS = (("month", 1),)
OWN = " (the assistant's own sum, please check it)"


class CannotSum(ValueError):
    """Said back to the model in plain words, so it can ask or look again."""


@dataclass(frozen=True)
class Amount:
    value: Fraction | date
    dims: Dims = ()


@dataclass(frozen=True)
class Sum:
    line: str
    sources: tuple[int, ...]

    def as_hit(self, number: int) -> Hit:
        """A sum can be quoted like a page. The pages of its inputs stay with the evidence it is kept in."""
        return Hit(piece=-number, file="", page=0, spots=[], paper="Calculation", dated=None, heading="", clause=None, kind="sum", body=self.line,
                   how=None, code="sum", words="calculated", only_in=None, by_person=False, origin="sum")


def _shown(value: Fraction | date, unit: str) -> tuple[str, bool]:
    """The figure as text, and whether it is exact."""
    if isinstance(value, date):
        return value.isoformat(), True
    rounded = round(value, 2)
    return f"{float(rounded):.2f}".rstrip("0").rstrip(".") + (f" {unit}" if unit else ""), rounded == value


def _later(start: date, months: int) -> date:
    year, month = divmod(start.year * 12 + start.month - 1 + months, 12)
    return date(year, month + 1, min(start.day, calendar.monthrange(year, month + 1)[1]))


def _dims(a: Dims, b: Dims, sign: int) -> Dims:
    total = dict(a)
    for base, power in b:
        total[base] = total.get(base, 0) + sign * power
    return tuple(sorted((base, power) for base, power in total.items() if power))


def _true_unit(name: str, value: float, unit: str, words: str, page: Hit | None, said: str) -> str:
    """The unit is read from the page or from the person's words, never taken from the model. Refused only where the page leaves it open."""
    figure, there = f"{value:g}", set()
    if page is None:
        there = units_of(said).get(figure, set())
    else:
        row, top = _row(words, page.body), table_top(page.body)
        in_table = row.strip().startswith("|")
        there = units_of(words).get(figure) or (column_units(row, top).get(figure) if in_table else None) or units_of(whole(words, page.body)).get(figure, set())
        titles = titles_of(figure, row, top) if in_table else [whole(words, page.body)]
        if (name == "ratio" or unit not in there) and any(RATIO_WORDS.search(title) for title in titles):
            return "number"  # a floor area ratio has no unit, whatever the model calls it
    if there == {"mm", "m"}:
        return "m"
    if len(there) == 1:
        return next(iter(there))
    if there and unit not in there:
        raise CannotSum(f"{name}: {figure} is in {' or '.join(sorted(there))}, not in {unit or 'a plain number'}")
    if not there and unit == "rs" and page is not None and MONEY.search(f"{page.heading}\n{page.body.split('|', 1)[0][-200:] if '|' in page.body else ''}\n{table_top(page.body)}\n{whole(words, page.body)}"):
        return unit  # a table of fees in an official Indian paper is in rupees, also where no column says so
    if not there and unit not in ("", "number"):
        raise CannotSum(f"{name}: the unit of {figure} does not stand " + ("in what the person said: ask for it" if page is None else "with it on the page: copy the words that name it"))
    return unit


def _full_row(words: str, figure: str, body: str, said: str) -> str | None:
    """Only the figure was copied from a table: the row that has it as a cell, when exactly one such row fits the person's measures."""
    if words.strip(" |") != figure or not figure:
        return None
    rows = [line for line in body.split("\n") if line.startswith("|") and figure in [cell.strip() for cell in line.strip().strip("|").split("|")]]
    fits = [row for row in rows if not misfit(row, table_top(body), facts_of(said))]
    return fits[0] if len(fits) == 1 else None


def _input(given: Mapping[str, Any], source: Callable[[int], Hit | None], said: str) -> tuple[Amount, str]:
    name, text, unit, number = given["name"], str(given["value"]).strip(), given["unit"].strip().lower(), given["source"]
    if any(name in unit for name in COUNTRY_UNITS):
        raise CannotSum(f"a {unit} is not the same size everywhere: use the square metres that stand in what the person said, or ask for them")
    if unit != "date" and unit not in UNITS:
        raise CannotSum(f'"{given["unit"]}" is no unit I know. Units: {", ".join(UNIT_NAMES)}')
    if number:
        page = source(number)
        if page is None:
            raise CannotSum(f"{name}: there is no source {number}")
        given = {**given, "words": _full_row(given["words"], text, page.body, said) or from_body(given["words"], page)}
        if any(quoted(piece, page.body) is None for piece in pieces(given["words"])):
            raise CannotSum(f'{name}: the words "{given["words"][:80]}" do not stand in source {number}. Copy them exactly')
        if misfit(given["words"], table_top(page.body), facts_of(said)):
            raise CannotSum(f"{name}: this row of the table is for another plot size, road or height than the person has")
        other = fit(_row(given["words"], page.body) if "|" in given["words"] else whole(given["words"], page.body), page, case_of(said), [text]).against
        if other:
            raise CannotSum(f"{name}: {other}")
        if UNCLEAR.strip() in given["words"] or _unclear_nearby(given["words"], page.body):
            raise CannotSum(f"{name}: this figure is hard to read in the scan, so no sum is made with it")
    if unit == "date":
        try:
            day = date.fromisoformat(text)
        except ValueError:
            raise CannotSum(f"{name}: write the day as yyyy-mm-dd") from None
        if not {f"{day.year}", f"{day.day}"} <= _figures(given["words"] if number else said):
            raise CannotSum(f"{name}: nobody said {text}" if not number else f"{name}: {text} is not in the words you copied")
        return Amount(day), text
    try:
        value = Fraction(text.replace(",", ""))
    except (ValueError, ZeroDivisionError):
        raise CannotSum(f"{name}: {text} is not a plain figure") from None
    if f"{float(value):g}" not in _figures(given["words"] if number else said):
        raise CannotSum(f"{name}: {text} is not in the words you copied" if number else f"{name}: nobody said {text}")
    unit = _true_unit(name, float(value), unit, given["words"], source(number) if number else None, said)
    factor, dims = UNITS[unit]
    sign = "%" if unit == "percent" else f" {unit}" if unit not in ("", "number") else ""
    return Amount(value * factor, dims), f"{float(value):g}{sign}"


def _work(node: ast.AST, known: Mapping[str, tuple[Amount, str]], used: set[str]) -> tuple[Amount | bool, str]:
    """The result of this bit of the formula, and the bit with figures in place of names."""
    if isinstance(node, ast.Name):
        if node.id not in known:
            raise CannotSum(f"{node.id} is in the formula but not among the inputs")
        used.add(node.id)
        return known[node.id]
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        if node.value not in FREE:
            raise CannotSum(f"{node.value} must be an input with its source, not a figure inside the formula. A figure that stands on a page needs no sum")
        return Amount(Fraction(node.value)), str(node.value)
    if isinstance(node, ast.Compare) and len(node.ops) == 1 and type(node.ops[0]) in COMPARE:
        (a, left), (b, right) = _work(node.left, known, used), _work(node.comparators[0], known, used)
        if isinstance(a, bool) or isinstance(b, bool) or a.dims != b.dims or type(a.value) is not type(b.value):
            raise CannotSum("these two can not be compared: their units differ")
        sign, holds = COMPARE[type(node.ops[0])]
        return holds(a.value, b.value), f"{left} {sign} {right}"
    if isinstance(node, ast.BinOp) and type(node.op) in SIGNS:
        (a, left), (b, right) = _work(node.left, known, used), _work(node.right, known, used)
        if isinstance(a, bool) or isinstance(b, bool):
            raise CannotSum("a yes or no can not go into a sum")
        weak = isinstance(node.op, (ast.Mult, ast.Div))
        left, right = (f"({t})" if weak and isinstance(n, ast.BinOp) and type(n.op) in (ast.Add, ast.Sub) else t for n, t in ((node.left, left), (node.right, right)))
        if isinstance(node.right, ast.BinOp) and isinstance(node.op, (ast.Sub, ast.Div)) and not right.startswith("("):
            right = f"({right})"
        return _two(a, b, type(node.op)), f"{left} {SIGNS[type(node.op)]} {right}"
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in CALLS and node.args and not node.keywords:
        done = [_work(arg, known, used) for arg in node.args]
        amounts = [amount for amount, _ in done]
        if any(isinstance(a, bool) or isinstance(a.value, date) for a in amounts) or len({a.dims for a in amounts}) > 1:
            raise CannotSum(f"{node.func.id} needs figures of one unit")
        if node.func.id in ("ceil", "floor") and len(amounts) != 1:
            raise CannotSum(f"{node.func.id} takes one figure")
        values = [a.value for a in amounts]
        got = CALLS[node.func.id](values[0]) if len(values) == 1 else CALLS[node.func.id](*values)
        text = ", ".join(text for _, text in done)
        shown = {"ceil": f"{text}, rounded up", "floor": f"{text}, rounded down"}.get(node.func.id, f"{node.func.id}({text})")
        return Amount(Fraction(got), amounts[0].dims), shown
    raise CannotSum("this formula can not be read: use names, + - * / ( ), min, max, ceil, floor and one >=, <=, > or <")


def _two(a: Amount, b: Amount, op: type) -> Amount:
    if isinstance(a.value, date) or isinstance(b.value, date):
        step = b if isinstance(a.value, date) else a
        start = a.value if isinstance(a.value, date) else b.value
        if isinstance(a.value, date) and isinstance(b.value, date) and op is ast.Sub:
            return Amount(Fraction((a.value - b.value).days), (("day", 1),))
        if isinstance(step.value, date) or op not in (ast.Add, ast.Sub) or (op is ast.Sub and step is a) or step.value.denominator != 1:
            raise CannotSum("with a day you can only add or take away whole days, months or years")
        move = int(step.value) * (1 if op is ast.Add else -1)
        if step.dims == (("day", 1),):
            return Amount(start + timedelta(days=move))
        if step.dims == (("month", 1),):
            return Amount(_later(start, move))
        raise CannotSum("with a day you can only add or take away whole days, months or years")
    if op in (ast.Add, ast.Sub):
        if a.dims != b.dims:
            raise CannotSum(f"{SHOWN.get(a.dims) or 'a number'} and {SHOWN.get(b.dims) or 'a number'} can not be added or taken from each other")
        return Amount(a.value + b.value if op is ast.Add else a.value - b.value, a.dims)
    if op is ast.Mult:
        return Amount(a.value * b.value, _dims(a.dims, b.dims, 1))
    if b.value == 0:
        raise CannotSum("nothing can be divided by zero")
    return Amount(a.value / b.value, _dims(a.dims, b.dims, -1))


def _made(call: Mapping[str, Any]) -> tuple[Kind, str, list[dict[str, Any]]]:
    """The formula of a named sum, with a name of its own for every input."""
    kind = KINDS.get(call["kind"])
    if kind is None:
        raise CannotSum(f'"{call["kind"]}" is no sum I know')
    if call["kind"] == "own":
        return kind, call["formula"], list(call["inputs"])
    roles = set(re.findall(r"[a-z]+", kind.formula)) - set(CALLS)
    many = [given if given["name"] in roles or "takes" not in roles else {**given, "name": "takes"} for given in call["inputs"]]  # "second floor fee" is one of the takes
    takes = [f"takes{n}" for n, given in enumerate(many) if given["name"] == "takes"]
    inputs = [{**given, "name": f"takes{n}"} if given["name"] == "takes" else given for n, given in enumerate(many)]
    if call["kind"] == "fee" and {given["name"]: bool(given["source"]) for given in many} == {"amount": True, "rate": False}:  # turned round: the rate is what the paper says
        turned = {"amount": "rate", "rate": "amount"}
        many = inputs = [{**given, "name": turned[given["name"]]} for given in many]
    names = [given["name"] for given in many]
    if call["kind"] == "buildable" and roles - set(names) and roles - set(names) <= {"left", "right", "front", "back"}:
        raise CannotSum(f"buildable needs left and right, front and back, each side as its own input: {', '.join(sorted(roles - set(names)))} is missing. "
                        "Where one rule speaks for both sides, give it twice")
    if set(names) != roles or any(names.count(name) > 1 for name in roles - {"takes"}):
        raise CannotSum(f"{call['kind']} needs these inputs by name: {', '.join(sorted(roles))}" + ("; takes may come several times" if "takes" in roles else ""))
    if call["kind"] == "total" and len(takes) < 2:
        raise CannotSum("a total needs at least two figures. For several years of one fee use fee, with the years as amount")
    formula = {"left_after": " - ".join(["whole", *takes]), "total": " + ".join(takes)}.get(call["kind"], kind.formula)
    return kind, formula, inputs


def _right_page(kind: Kind, inputs: Sequence[Mapping[str, Any]], source: Callable[[int], Hit | None]) -> str:
    """A ratio must come from a page about ratios, a least measure from words that say so. Returns what the reader must be told."""
    note = ""
    for given in inputs:
        page = source(given["source"]) if given["source"] else None
        if given["name"] in kind.rule:
            if page is None:
                raise CannotSum(f"{given['name']} is what a rule says: it needs a source, the person's words do not prove it")
            if page.origin == "sum":  # a limit that was worked out before, from its own proven figures
                continue
            if page.origin != "law":
                note = " (the limit is from an office file, not from a rule)"
        if kind.speaks and kind.speaks[0] == given["name"] and page is not None and page.origin != "sum":
            around = f"{page.heading}\n{table_top(page.body)}\n{whole(given['words'], page.body)}"
            if given["name"] in ("least", "most"):
                against = MOST if given["name"] == "least" else LEAST
                if against.search(around) and not kind.speaks[1].search(around):
                    raise CannotSum(f"source {given['source']} gives the opposite of {kind.speaks[2]}: use {'is_within' if given['name'] == 'least' else 'is_enough'}")
                if not kind.speaks[1].search(around):
                    note = note or " (the page does not say in so many words that this is the limit, please check)"
            elif not kind.speaks[1].search(around):
                raise CannotSum(f"source {given['source']} does not speak of {kind.speaks[2]} there")
    return note


def _over_time(known: dict[str, tuple[Amount, str]], rate: Mapping[str, Any], source: Callable[[int], Hit | None]) -> dict[str, tuple[Amount, str]]:
    """Years of a yearly fee: how often the fee is due. Only when its page says for how long one fee counts."""
    (amount, shown), page = known["amount"], source(rate["source"]) if rate["source"] else None
    if amount.dims != MONTHS or known["rate"][0].dims != UNITS["rs"][1]:
        return known
    around = f"{page.heading}\n{table_top(page.body)}\n{whole(rate['words'], page.body)}\n{page.body}" if page else ""
    near = [months for months, says in PER.items() if says.search(whole(rate["words"], page.body))] if page else []
    lasts = near or [months for months, says in PER.items() if says.search(around)]
    if len(lasts) != 1:
        raise CannotSum("the page does not say for how long this fee counts, so it can not be multiplied with a time")
    return {**known, "amount": (Amount(amount.value / lasts[0]), shown)}


def _own_formula(call: Mapping[str, Any], inputs: Sequence[Mapping[str, Any]], known: Mapping[str, tuple[Amount, str]], named: str) -> str:
    """A named sum has its own formula. When the one that came with it says something else ("2 * street + 2 * yard" beside a plain total), the named one would be wrong without a word.
    Returns the other formula, in the names of the inputs here. "" when both say the same, or when it can not be read: then the named one stands, as it is proven to fit its inputs."""
    said = [given["name"] for given in call["inputs"]]
    if not (call.get("formula") or "").strip() or len(set(said)) < len(said):
        return ""
    names = {old: given["name"] for old, given in zip(said, inputs, strict=True)}
    try:
        tree = ast.parse(call["formula"], mode="eval").body
        for node in ast.walk(tree):
            if isinstance(node, ast.Name) and node.id not in CALLS:
                node.id = names[node.id]
        used: set[str] = set()
        theirs, mine = _work(tree, known, used)[0], _work(ast.parse(named, mode="eval").body, known, set())[0]
    except (CannotSum, SyntaxError, ValueError, KeyError, RecursionError):
        return ""
    return ast.unparse(tree) if theirs != mine and used == set(known) else ""


def calculate(call: Mapping[str, Any], source: Callable[[int], Hit | None], said: str) -> Sum:
    """source: the numbered evidence. said: the person's own words; only there a figure needs no page."""
    if call["kind"] == "floor_parts":
        return _floor_parts(call, source, said)
    kind, formula, inputs = _made(call)
    note = _right_page(kind, inputs, source) if call["kind"] != "own" else OWN
    known = {given["name"]: _input(given, source, said) for given in inputs}
    if call["kind"] == "change_unit" and any(given["unit"].strip().lower() == (call.get("unit") or "").strip().lower() for given in inputs):
        raise CannotSum("it is already in this unit, there is nothing to work out")
    if call["kind"] != "own" and (other := _own_formula(call, inputs, known, formula)):
        done = _calculated({**call, "formula": other, "inputs": inputs, "unit": call.get("unit") or ""}, known)
        return Sum(done.line + OWN, done.sources)
    if call["kind"] == "fee":
        known = _over_time(known, next(given for given in inputs if given["name"] == "rate"), source)
    if call["kind"] == "buildable" and any(known[side][0].value <= sum(known[gap][0].value for gap in gaps) for side, gaps in (("width", ("left", "right")), ("depth", ("front", "back")))):
        raise CannotSum("nothing is left of the plot inside these open spaces: check width, depth and the gaps")
    done = _calculated({**call, "formula": formula, "inputs": inputs, "unit": call.get("unit") or kind.unit}, known)
    return Sum(done.line + note, done.sources)


def _floor_parts(call: Mapping[str, Any], source: Callable[[int], Hit | None], said: str) -> Sum:
    """What may be built altogether, one step for each part, every ratio from a page that speaks of ratios."""
    inputs, notes = list(call["inputs"]), []
    if strange := {given["name"] for given in inputs} - ROLES:
        raise CannotSum(f"floor_parts takes only {', '.join(sorted(ROLES))}, not {', '.join(sorted(strange))}")
    known: dict[str, list[tuple[Amount, str]]] = {}
    for given in inputs:
        notes.append(_right_page(Kind("", "", RATIOS, (given["name"], RATIO_WORDS, "floor area ratio") if given["name"] in RATIOS else None), [given], source))
        known.setdefault(given["name"], []).append(_input(given, source, said))
    line = in_parts(call, known, CannotSum)
    return Sum(f"{call['what'].replace('_', ' ').strip() or 'Floor area'}: {line}{next((n for n in notes if n), '')}", tuple(dict.fromkeys(given["source"] for given in inputs if given["source"])))


def _calculated(call: Mapping[str, Any], known: Mapping[str, tuple[Amount, str]]) -> Sum:
    try:
        tree = ast.parse(call["formula"], mode="eval").body
    except (SyntaxError, ValueError, RecursionError):
        raise CannotSum("this formula can not be read") from None
    used: set[str] = set()
    result, shown = _work(tree, known, used)
    if set(known) - used:
        raise CannotSum(f"{', '.join(sorted(set(known) - used))} is given but not used in the formula")
    sources = tuple(dict.fromkeys(given["source"] for given in call["inputs"] if given["source"]))
    what = call["what"].replace("_", " ").strip() or "Result"
    if isinstance(result, bool):
        return Sum(f"{what}: {shown}: {'yes' if result else 'no'}", sources)
    unit = call.get("unit", "").strip().lower()
    value = result.value
    if isinstance(value, date):
        return Sum(f"{what}: {shown} = {value.isoformat()}", sources)
    if unit and unit != "date":
        if unit not in UNITS or UNITS[unit][1] != result.dims:
            raise CannotSum(f"the result is not in the unit {unit}")
        value = value / UNITS[unit][0]
    elif result.dims not in SHOWN:
        raise CannotSum("the units of this formula do not fit together")
    figure, exact = _shown(value, ("%" if unit == "percent" else unit) if unit not in ("", "number") else SHOWN[result.dims])
    return Sum(f"{what}: {shown} {'=' if exact else '≈'} {figure}", sources)

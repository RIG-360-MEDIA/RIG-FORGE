"""The floor area of a plot in its parts: what the plot has by itself, and what may come on top by paying, near a metro line, for a green building.
Each part has its own page. The most that a rule allows altogether cuts the total."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from fractions import Fraction
from typing import Any

EXTRAS = {"paid": "paid extra", "transit": "near transit", "green": "green building", "extra": "extra"}
ROLES = {"plot", "base", "most", *EXTRAS}
RATIOS = ("base", "most", *EXTRAS)  # all of these only a rule can give


def _plain(value: Fraction) -> str:
    return f"{float(round(value, 2)):.2f}".rstrip("0").rstrip(".")


def in_parts(call: Mapping[str, Any], known: Mapping[str, Sequence[tuple[Any, str]]], refuse: Callable[[str], Exception]) -> str:
    """known: role to its proven amounts and how they are shown. An extra in percent is a share of what the plot has by itself."""
    for role in ("plot", "base", "most"):
        if len(known.get(role, ())) != (1 if role != "most" else len(known.get(role, ()))) or len(known.get(role, ())) > 1:
            raise refuse(f"floor_parts needs {role} once")
    extras = [(name, amount, shown) for name in EXTRAS for amount, shown in known.get(name, ())]
    if not extras:
        raise refuse("floor_parts needs at least one extra (paid, transit, green or extra). For the plot alone use floor_area")
    (plot, plot_shown), (base, base_shown) = known["plot"][0], known["base"][0]
    if plot.dims != (("m", 2),) or base.dims:
        raise refuse("plot must be an area and base a floor area ratio")
    own = plot.value * base.value
    steps, total, ratio = [f"base {plot_shown} × {base_shown} = {_plain(own)} sqm"], own, base.value
    for name, amount, shown in extras:
        if amount.dims == (("m", 2),):  # already an area, such as a fixed bonus
            more, step = amount.value, shown
        elif amount.dims:
            raise refuse(f"{name} must be a ratio, a percent of the base, or an area")
        else:
            of_base = shown.endswith("%")
            more = (own if of_base else plot.value) * amount.value
            step = f"{_plain(own)} sqm × {shown} = {_plain(more)} sqm" if of_base else f"{plot_shown} × {shown} = {_plain(more)} sqm"
        total, ratio = total + more, ratio + more / plot.value
        steps.append(f"{EXTRAS[name]} {step}")
    line = f"{'; '.join(steps)}; together {_plain(total)} sqm (ratio {_plain(ratio)})"
    for most, shown in known.get("most", ()):
        if most.dims:
            raise refuse("most is the highest floor area ratio altogether")
        if ratio > most.value:
            total = plot.value * most.value
            line += f"; but at most {plot_shown} × {shown}"
        else:
            line += f"; within the highest ratio {shown}"
    return f"{line} = {_plain(total)} sqm"

"""Gold schema v2 rules (plan ST0.03.03): defects G1-G6 as mandatory fields.

The rules here are the executable form of eval/LABEL-GUIDE-v2.md and
eval/gold-schema-v2.json; `violations(item)` lists every broken rule as
(code, message). Codes: G1-G6 (the gold defects of the 13 Dec measurement
audit), S4 (unit outside the enum), S6 (trap without its resolution), LEX
(wording / overlap fields), LAB (labelling provenance), BASE (basic fields).

Pure standard library, so CI runs it without installs.
"""
from __future__ import annotations

import json
import os
import re
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
UNITS_FILE = os.path.join(HERE, "..", "..", "eval", "units-v2.json")

BEHAVIOURS = ("answer", "abstain", "clarify", "trap", "false_premise")
LEGAL_STATUS = ("notified", "draft", "superseded", "withdrawn", "model", "guidance")
LEGAL_BASIS = ("page", "registry", "page+registry")
WORDING = ("page", "agent-rewrite", "blind-paraphrase")
TRAP_RESOLUTION = ("answer", "abstain")
LABEL_METHOD = "two-blind-agents+adjudicator"
# BY-DEV v1 items (9 Dec): writer agent + one blind label agent + adjudicator.
# Accepted only for BY-DEV v1.1 (legacy_ok); every new set uses LABEL_METHOD.
LEGACY_METHOD = "v1-writer+blind-label"


def _load_units() -> dict:
    with open(UNITS_FILE, encoding="utf-8") as f:
        return json.load(f)


UNITS = _load_units()
_UNIT_BY_LOWER = {u.lower(): u for u in UNITS["units"]}
_ALIASES = {k.lower(): v for k, v in UNITS["aliases"].items()}


def _unit_key(raw: str) -> str:
    s = re.sub(r"\s+", " ", (raw or "").strip().lower())
    return s


def normalise_unit(raw: str | None) -> str | None:
    """The enum unit for a gold unit string, or None when it is not known."""
    if raw is None:
        return None
    key = _unit_key(raw)
    if key in _UNIT_BY_LOWER:
        return _UNIT_BY_LOWER[key]
    if key in _ALIASES:
        return _ALIASES[key]
    bare = re.sub(r"\s*\([^)]*\)\s*$", "", key)   # "far as printed (3.00)"
    if bare in _UNIT_BY_LOWER:
        return _UNIT_BY_LOWER[bare]
    return _ALIASES.get(bare)


def far_printed_x100(raw_unit: str | None, gold_figure: float | None) -> bool:
    """Scorer defect S8: the gold FAR is printed as a whole number (300 = 3.00)."""
    key = _unit_key(raw_unit or "")
    cfg = UNITS["far_printed_x100"]
    if any(p in key for p in cfg["patterns"]):
        return True
    return normalise_unit(raw_unit) == "ratio" and gold_figure is not None and gold_figure >= cfg["ratio_min"]


def _norm_token(t: str) -> str:
    out = []
    for ch in unicodedata.normalize("NFKC", t).lower():
        cat = unicodedata.category(ch)
        if cat == "Nd":
            out.append(str(unicodedata.digit(ch, 0)))
        elif cat[0] in "LNM" or ch == ".":
            out.append(ch)
    return "".join(out).strip(".")


def tokens(text: str) -> set[str]:
    return {t for t in (_norm_token(x) for x in (text or "").split()) if t}


def token_overlap(question: str, quote: str) -> float:
    """Token Jaccard between the question and its evidence quote(s) (lexical-bias field)."""
    a, b = tokens(question), tokens(quote)
    if not a or not b:
        return 0.0
    return round(len(a & b) / len(a | b), 3)


def behaviour_of(it: dict) -> str | None:
    b = it.get("expected_behaviour")
    if b == "abstain" and it.get("category") == "false_premise":
        return "false_premise"
    return b


def is_numeric(it: dict) -> bool:
    return it.get("type") == "numeric" and behaviour_of(it) in ("answer", "trap")


def _nonempty(s) -> bool:
    return isinstance(s, str) and bool(s.strip())


def _check_numeric(exp: dict, out: list) -> None:
    unit_raw = exp.get("unit")
    unit = normalise_unit(unit_raw)
    if unit is None:
        out.append(("S4", f"unit {unit_raw!r} is not in eval/units-v2.json"))
    if unit == "mixed":
        parts = exp.get("parts")
        if not isinstance(parts, list) or len(parts) < 2:
            out.append(("G5", "a compound value (unit mixed) needs parts[] with one entry per figure"))
            return
        for i, p in enumerate(parts):
            if not _nonempty(p.get("label")) or normalise_unit(p.get("unit")) is None or not p.get("alternatives"):
                out.append(("G5", f"parts[{i}] needs label, a unit in the enum and alternatives[]"))
        return
    alts = exp.get("alternatives")
    if not isinstance(alts, list) or not alts or not all(isinstance(x, (int, float)) for x in alts):
        out.append(("G5", "a numeric item needs alternatives[] (every accepted form of the figure, as numbers)"))
    if not isinstance(exp.get("computed"), bool):
        out.append(("G5", "a numeric item says computed true/false (printed figures are matched exactly)"))


def violations(it: dict, legacy_ok: bool = False) -> list[tuple[str, str]]:
    """Every schema v2 rule the item breaks, as (code, message).
    legacy_ok: BY-DEV v1.1 only, accepts the v1 labelling provenance."""
    out: list[tuple[str, str]] = []
    beh = it.get("expected_behaviour")
    if beh not in BEHAVIOURS:
        out.append(("BASE", f"expected_behaviour {beh!r} not in {BEHAVIOURS}"))
    for k in ("id", "question", "language", "category", "type"):
        if not _nonempty(it.get(k)):
            out.append(("BASE", f"{k} is required"))
    exp = it.get("expected") if isinstance(it.get("expected"), dict) else {}
    beh = behaviour_of(it)

    # G1: a reference answer for every behaviour, including what the right
    # clarifying question or abstention must say.
    if not _nonempty(exp.get("answer")):
        out.append(("G1", "expected.answer is required for every behaviour"))

    # G2: an abstention is right only where the library does not have the answer.
    if beh in ("abstain", "false_premise"):
        ev = exp.get("abstain_evidence")
        has_ev = isinstance(ev, list) and ev and all(_nonempty(e.get("family")) and _nonempty(e.get("why")) for e in ev)
        if not has_ev and exp.get("library_has_nothing") is not True:
            out.append(("G2", "abstain / false-premise items need abstain_evidence[] ({family, why}) or library_has_nothing=true"))

    # G3: the legal status of the source is settled by the labellers.
    if beh in ("answer", "trap"):
        src = it.get("source") if isinstance(it.get("source"), dict) else {}
        if src.get("legal_status") not in LEGAL_STATUS:
            out.append(("G3", f"source.legal_status must be one of {LEGAL_STATUS} (an unclear status means the item is not written)"))
        if src.get("legal_status_basis") not in LEGAL_BASIS:
            out.append(("G3", f"source.legal_status_basis must be one of {LEGAL_BASIS}"))

    # G4: ambiguity is declared, and only clarify items may be ambiguous.
    amb = it.get("ambiguous")
    if not isinstance(amb, bool):
        out.append(("G4", "ambiguous true/false is required"))
    elif amb and beh != "clarify":
        out.append(("G4", "an ambiguous item must be a clarify item (scored by behaviour only)"))

    # G5 and S4: figures in every accepted form, units from the enum.
    if is_numeric(it) and not (beh == "trap" and it.get("trap_resolution") == "abstain"):
        _check_numeric(exp, out)

    # G6: what a clarify item must ask for.
    if beh == "clarify":
        mp = it.get("missing_parameters")
        if not isinstance(mp, list) or not mp or not all(_nonempty(x) for x in mp):
            out.append(("G6", "clarify items need missing_parameters[] (non-empty)"))

    # S6: a trap says whether the right answer is a figure or an abstention.
    if beh == "trap" and it.get("trap_resolution") not in TRAP_RESOLUTION:
        out.append(("S6", f"trap items need trap_resolution in {TRAP_RESOLUTION}"))

    # Lexical bias (RT1-10, RT2-18).
    if it.get("wording") not in WORDING:
        out.append(("LEX", f"wording must be one of {WORDING}"))
    ov = it.get("overlap")
    if not isinstance(ov, (int, float)) or isinstance(ov, bool) or not 0 <= ov <= 1:
        out.append(("LEX", "overlap (token Jaccard question vs quote, 0..1) is required; compute with gold_v11.py auto"))

    # Labelling provenance: two blind labeller agents + adjudicator, page image checked (owner decision 15 Dec).
    lab = it.get("labelling") if isinstance(it.get("labelling"), dict) else {}
    ids = lab.get("labeller_ids")
    methods = (LABEL_METHOD, LEGACY_METHOD) if legacy_ok else (LABEL_METHOD,)
    if lab.get("method") not in methods:
        out.append(("LAB", f"labelling.method must be {LABEL_METHOD!r}"))
    if not isinstance(ids, list) or len(ids) != 2 or len(set(ids)) != 2:
        out.append(("LAB", "labelling.labeller_ids must name two different labeller runs"))
    if lab.get("page_image_checked") is not True:
        out.append(("LAB", "labelling.page_image_checked must be true (the page image is the authority)"))
    return out

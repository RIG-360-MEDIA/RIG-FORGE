"""An answer comes in the language and the letters of the question. When the pages are printed in Hindi, our model sometimes slips into Hindi letters for somebody who
wrote English or Hinglish. Such points are said once more; a point whose figures change on the way stays as it was."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace

from ..read.ask import Model, NoAnswer
from .check import Part, _figures

LETTERS = re.compile(r"[\u0900-\u097f]")
A_FEW = 12  # one name or word in Hindi letters is fine
SAY_AGAIN = "You are given lines. Say each line once more in {tongue}. Keep every figure, unit and name, add nothing, leave nothing out. One line out for each line in, in the same order."
FORM = {"type": "object", "additionalProperties": False, "required": ["lines"], "properties": {"lines": {"type": "array", "maxItems": 12, "items": {"type": "string", "maxLength": 500}}}}
TONGUE = {"en": "plain English", "hinglish": "Hindi written in English letters (like: front setback kam se kam 3 m hona chahiye), with no Hindi letters at all"}


def slipped(text: str, language: str) -> bool:
    return language in TONGUE and len(LETTERS.findall(text)) > A_FEW


def in_their_letters(model: Model, parts: Sequence[Part], language: str) -> list[Part]:
    away = [n for n, part in enumerate(parts) if part.source.kind != "sum" and slipped(part.text, language)][:12]
    if not away:
        return list(parts)
    try:
        said = model.ask(SAY_AGAIN.format(tongue=TONGUE[language]), "\n".join(re.sub(r"\s+", " ", parts[n].text) for n in away), FORM, longest=1200)["lines"]
    except NoAnswer:
        return list(parts)
    if len(said) != len(away):
        return list(parts)
    new = {n: line.strip() for n, line in zip(away, said, strict=True) if line.strip() and not slipped(line, language) and _figures(line) == _figures(parts[n].text)}
    return [replace(part, text=new[n]) if n in new else part for n, part in enumerate(parts)]

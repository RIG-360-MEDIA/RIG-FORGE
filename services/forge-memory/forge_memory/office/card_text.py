"""What stands on the first pages: title block of a drawing, head of a letter, and the figures of a building."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterator
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .card_rules import Field, FileFacts

# Captions and standing words of a title block: a value that is one of these, or holds one, is no value.
CAPTION = re.compile(r"\b(signature|reference|project\s*(?:no|number|code)|sheet\s*no|drg|dwg|drawn|checked|approved|scale|date|north|notes?|key\s*plan|architect|"
                     r"consultant|owner|client|contractor|title|revision|description|sr\.?\s*no|seal|stamp|all rights|copyright)\b", re.I)
NAMED = re.compile(r"^(?:m/s|mr|mrs|ms|dr|sh|shri|smt|col|major)\b|\b(?:pvt|private|limited|ltd|llp|trust|society|foundation|associates)\b", re.I)
DRAWN_WORD = re.compile(r"\b(plans?|elevations?|sections?|details?|layouts?|schedule|views?|drawing)\b", re.I)
SPLIT = re.compile(r"[\n;|]+")
STATES = ("Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh",
          "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland",
          "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal")
STATE = re.compile(r"\b(" + "|".join(STATES) + r")\b", re.I)
# label : value on one line. The group "v" is the value.
LABELS = {
    "client": r"(?:client(?:'?s)?(?:\s*name)?|owner(?:\s*name)?)",
    "project_line": r"(?:project(?:\s*(?:name|title))?|name of (?:the )?(?:work|project))",
    "site_address": r"(?:site\s*(?:address|location|at)|project\s*(?:address|location))",
    "sheet_title": r"(?:(?:drawing|drg|sheet)\s*title|title)",
    "sheet_number": r"(?:(?:drg|dwg|drawing|sheet)\.?\s*(?:no|number)\.?|(?:drg|dwg)\.?\s*#)",
    "made_by": r"(?:drawn\s*by|prepared\s*by|designed\s*by|drawn)",
    "consultant": r"(?:(?:structural|mep|electrical|plumbing|landscape|pmc|interior)\s*(?:consultants?|engineers?)|consultants?)",
    "sent_by": r"(?:from)",
    "sent_to": r"(?:to\s*(?=:))",
}
LABEL = {name: re.compile(rf"^\s*{words}\s*(?P<sep>[:=\-–])?\s*(?P<v>.*)$", re.I) for name, words in LABELS.items()}
ANY_LABEL = re.compile(r"^\s*(?:" + "|".join(LABELS.values()) + r"|scale|date|rev(?:ision)?(?:\s*no\.?)?|checked(?:\s*by)?|north|notes?|key plan)\s*[:=\-–]?\s*$", re.I)
SCALE = re.compile(r"\bscale\b[\s:=\-;]{0,6}(1\s*:\s*\d{1,5}|n\.?t\.?s\.?|not to scale)", re.I)
REVISION = re.compile(r"\brev(?:ision)?\.?\s*(?:no\.?)?\s*[:=\-]?\s*R?(\d{1,2})\b", re.I)
DATE = re.compile(r"\bdated?\b\.?\s*[:=\-]?\s*(?:(\d{1,2})[./\-](\d{1,2})[./\-](\d{2,4})|(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9})[\s,\-]+(\d{4}))", re.I)
LETTER_DAY = re.compile(r"(?m)^\s*(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9})[\s,\-]+(\d{4})\s*$")
PLOT = re.compile(r"\b(?:plot|khasra)\s*(?:no\.?|number)\s*[:=\-]?\s*([A-Z]{0,3}[\-/]?\d[A-Z0-9\-/]{0,12})", re.I)
AREA = r"\s*(?:\([^)]{0,30}\))?\s*[:=\-]?\s*([\d][\d,]*(?:\.\d+)?\s*(?:sq\.?\s*(?:m(?:t|tr|trs|eters?)?|ft|feet|y(?:d|ds|ards?))\.?|sqm|sqft|sft|m2|m²|acres?|hectares?))"
FIGURES = {
    "plot_area": re.compile(r"\b(?:plot|site)\s*area" + AREA, re.I),
    "built_area": re.compile(r"\b(?:built[\s\-]*up|covered|construction)\s*area" + AREA, re.I),
    "height": re.compile(r"\b(?:building\s*)?height\s*[:=\-]\s*([\d.]+\s*(?:m|mm|ft|feet|meters?)\b)", re.I),
    "floors": re.compile(r"(?<![a-z0-9])((?:[BS]\s*\+\s*)*[GS]\s*\+\s*\d{1,2})(?![a-z0-9])", re.I),
}
USE = re.compile(r"\b(residential|commercial|institutional|industrial|mixed[\s\-]use|hospitality|educational|group housing)\b", re.I)
AUTHORITY = re.compile(r"\b(municipal (?:corporation|council|committee)|[a-z]* ?development authority|town and country planning(?: department)?|"
                       r"nagar (?:nigam|palika|panchayat)|gram panchayat|fire (?:department|services?)|pollution control (?:board|committee))\b", re.I)
BYLAW = re.compile(r"\b(national building code|building (?:bye[\s\-]?laws|rules|code|regulations)|development control (?:rules|regulations)|zoning regulations)\b", re.I)
REFERENCE = re.compile(r"(?m)^\s*(?:our\s*|your\s*)?ref(?:erence)?\.?\s*(?:no\.?)?\s*[:\-]\s*([^\s,;]{3,60})", re.I)
LETTER = re.compile(r"\b(dear (?:sir|madam|sirs)|yours (?:faithfully|sincerely|truly))\b|(?m:^\s*(?:subject|sub)\s*:)", re.I)
TITLE_BLOCK = re.compile(r"\b(scale|drg\.?\s*no|dwg\.?\s*no|sheet\s*no|drawing\s*(?:no|title)|drawn\s*by)\b", re.I)
PIN = re.compile(r"\b([A-Z][A-Za-z]+(?: [A-Z][a-z]+)?)\s*[\-–]?\s*[1-8]\d{5}\b")


def source_of(f: FileFacts, text: str) -> str:
    if f.kind == "archive":
        return "inside a zip"
    if f.kind == "drawing" or TITLE_BLOCK.search(text):
        return "title block"
    return "letter head" if LETTER.search(text) else "words inside"


def _labelled(segments: list[str], made: type, source: str, page: int) -> Iterator:
    """Values behind a label. On the same line it is a fact; taken from the next line it is only a guess."""
    for n, segment in enumerate(segments):
        for name, pattern in LABEL.items():
            found = pattern.match(segment)
            if not found:
                continue
            value, sure = found["v"].strip(), 0.85 if found["sep"] else 0.6
            if found["v"].strip() and not found["sep"]:
                continue  # "Title deed", "Client meeting": a label stands before a colon or alone on its line
            if not value and n + 1 < len(segments) and not ANY_LABEL.match(segments[n + 1]):
                value, sure = segments[n + 1].strip(), 0.6
            if name == "title" or (name == "sheet_number" and not re.search(r"\d", value)) or len(value) < 2 or ANY_LABEL.match(value):
                continue
            if name in ("client", "sheet_title", "made_by", "project_line", "sent_to", "sent_by") and CAPTION.search(value):
                continue
            if name == "sheet_title" and not DRAWN_WORD.search(value):
                continue
            if name == "client" and not NAMED.search(value):
                sure = min(sure, 0.6)
            yield made(name, value, source, sure, page)


def _day(found: re.Match) -> str | None:
    from .card_rules import MONTHS, day_of

    d, m, y, d2, month, y2 = found.groups() if found.re is DATE else (None, None, None, *found.groups())
    if d:
        return day_of(int(y), int(m), int(d))
    number = MONTHS.get(month[:3].lower())
    return day_of(int(y2), number, int(d2)) if number else None


def _address(text: str, made: type, source: str, sure: float, page: int) -> Iterator:
    if found := PLOT.search(text):
        yield made("plot_number", found[1], source, sure, page)
    if state := STATE.search(text):
        yield made("state", state[1].title(), source, sure, page)
        before = [part.strip() for part in text[:state.start()].split(",") if part.strip()]
        if before and re.fullmatch(r"[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?", before[-1]):
            yield made("town", before[-1], source, sure, page)
    if found := PIN.search(text):
        yield made("town", found[1], source, 0.6, page)


def _page(f: FileFacts, page: int, text: str) -> Iterator[Field]:
    from .card_rules import FLOOR, SUBJECT, Field, first

    source = source_of(f, text)
    segments = [part.strip() for part in SPLIT.split(text) if part.strip()]
    head = text[:4000]
    found = list(_labelled(segments, Field, source, page))
    yield from found
    said = {one.field: one for one in found}
    for name in ("site_address", "project_line"):
        if name in said:
            yield from _address(said[name].value, Field, source, said[name].sure, page)
    if "plot_number" not in said and (plot := PLOT.search(head)):
        yield Field("plot_number", plot[1], source, 0.6, page)
    if "sheet_title" in said:
        title, sure = said["sheet_title"].value, said["sheet_title"].sure
        if value := first(SUBJECT, title):
            yield Field("subject", value, source, sure, page)
        if value := first(FLOOR, title):
            yield Field("floor", value, source, sure, page)
    if hit := SCALE.search(head):
        value = "not to scale" if hit[1][0].lower() == "n" else re.sub(r"\s", "", hit[1])
        yield Field("scale", value, source, 0.85, page)
    if hit := REVISION.search(head):
        yield Field("revision", f"R{int(hit[1])}", source, 0.95 if source == "title block" else 0.6, page)
    hit = DATE.search(head) or (LETTER_DAY.search(head[:1500]) if source == "letter head" else None)
    if hit and (value := _day(hit)):
        yield Field("date_on_paper", value, source, 0.85, page)
    for name, pattern in FIGURES.items():
        if hit := pattern.search(head):
            yield Field(name, hit[1].upper().replace(" ", "") if name == "floors" else hit[1], source, 0.85 if name == "floors" else 0.7, page)
    title = " ".join(said[name].value for name in ("project_line", "sheet_title") if name in said)
    if hit := USE.search(title) or USE.search(head):
        yield Field("use", hit[1].lower(), source, 0.82 if USE.search(title) else 0.6, page)
    if hit := AUTHORITY.search(head):
        yield Field("authority", hit[1].strip(), source, 0.8, page)
    if hit := BYLAW.search(head):
        yield Field("uses_bylaw", hit[1], source, 0.8, page)
    if hit := REFERENCE.search(head):
        yield Field("reference", hit[1], source, 0.85, page)
    if source == "letter head":
        yield Field("doc_type", "letter", source, 0.85, page)
        for n, segment in enumerate(segments[:40]):
            if re.fullmatch(r"to\s*,?", segment, re.I) and n + 1 < len(segments):
                yield Field("sent_to", segments[n + 1], source, 0.8, page)
                break
    elif source == "title block":
        yield Field("doc_type", "drawing", source, 0.8, page)


# What the reading of a drawing or model took from the file's own header.
MADE_WITH = re.compile(r"(?m)^(AutoCAD format \d{4}|Revit 20\d\d)$")
MEMBER = re.compile(r"(?m)^Inside the archive: (?P<path>.+?) \| \d+ \| (?:\d{4}-\d\d-\d\d|-)$")


def _whole_file(f: FileFacts) -> Iterator[Field]:
    from .card_rules import Field

    words = "\n".join(text for _, text in f.pages)
    if found := MADE_WITH.search(words):
        yield Field("program", found[1].replace("AutoCAD format", "AutoCAD, file format of"), "program", 1.0)
    if members := MEMBER.findall(words):
        endings = [path.rsplit(".", 1)[-1].lower() for path in members if "." in path]
        most = ", ".join(f"{e} {n}" for e, n in Counter(endings).most_common(4))
        yield Field("files_inside", f"at least {len(members)} ({most})", "inside a zip", 0.9)


def read_inside(f: FileFacts) -> Iterator[Field]:
    yield from _whole_file(f)
    for page, text in f.pages:
        yield from _page(f, page, text)

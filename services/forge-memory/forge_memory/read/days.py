"""Is the day on a card printed in the paper, and in which role? A wrong day puts the wrong text first.
The paper's own day counts: "NOTIFICATION, The 17th September, 2024", "Dated: 17-07-2017". The day of the gazette counts only when the paper prints no other; the day of the
Governor's assent and the day of a paper that is only cited never do."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from itertools import accumulate

from .starts import MONTHS

HINDI = {name: n for n, names in enumerate(("जनवरी", "फरवरी फ़रवरी फरवररी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितम्बर सितंबर सितम्‍बर", "अक्टूबर अक्तूबर अक्‍टूबर", "नवम्बर नवंबर नवम्‍बर", "दिसम्बर दिसंबर दिसम्‍बर"), 1)
         for name in names.split()}
NAMES = "|".join(sorted((*MONTHS, *HINDI), key=len, reverse=True))
DAY = re.compile(rf"(?<!\d)(?<!\d[/.-])(?P<d>\d{{1,2}})(?:t?\s{{0,2}}(?:st|nd|rd|th))?\W{{0,3}}(?:day\s+of\s+)?(?P<m>{NAMES})\W{{1,3}}(?P<y>(?:19|20)\d\d)(?!\d)"
                 rf"|(?<!\d)(?<!\d[/.-])(?P<d2>\d{{1,2}})\s?[./-]\s?(?P<m2>\d{{1,2}})\s?[./-]\s?(?P<y2>(?:19|20)\d\d|\d\d)(?![\d/])"
                 rf"|\b(?P<m3>{NAMES})\s+(?P<d3>\d{{1,2}})\s?(?:st|nd|rd|th)?,?\s+(?P<y3>(?:19|20)\d\d)(?!\d)", re.I)
BROKEN = re.compile(r"[|।¦\"'“”]")  # "3 | December": the scan has lost a figure
WEEKDAY = re.compile(r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|वार)\W{1,4}(?:the\s+)?$", re.I)
GAZETTE = re.compile(r"\b(?:gaz(?:ette)?|saka|registered|r\.?n\.?i)\b|राजपत्र|गजट|शक", re.I)
ASSENT = re.compile(r"\bassent\b|अनुमति", re.I)
BLOCK = re.compile(r"(?:secretary|secy|commissioner|director|सचिव|आयुक्त)\W[^\n]{0,60}\n?\W{0,6}[^\n]{0,30}$", re.I)  # under a signature: in a gazette often the end of the paper before
OUR_OFFICES = re.compile(r"आवास|नगर|नियोजन|विधायी|विधि|अग्नि|पंचायत")
OTHER_OFFICES = re.compile(r"शिक्षा|न्यायालय|स्वास्थ्य|वन विभाग|वाणिज्यिक|\bhigh court\b", re.I)
SMALL = {"the", "and", "for", "act", "rules", "regulations", "code", "order", "policy", "notification", "laws", "bye", "byelaws"}
SIGNED = re.compile(r"\bsigned\s+by\b[^\n]*$", re.I)  # the stamp of a digital signature, on every page
HEAD = re.compile(r"(?:notification|order|memorandum|circular|corrigendum|public notice|अधिसूचना|आदेश|शुद्धि\s?पत्र)\W{0,12}(?:dated?\W{0,4})?(?:[A-Z][a-z]+(?:\s[A-Z][a-z]+)?\W{1,4})?(?:the\s+)?$", re.I)
DATED = re.compile(r"(?:\bdated?|\bdt|दिनांक|तारीख)\W{0,6}(?:[A-Z][a-z]+\W{1,3})?(?:the\s+)?$", re.I)
TOWN = re.compile(r"(?:^|\n)\W{0,3}[A-Z][A-Za-z]+(?:\s[A-Z][a-z]+)?\W{1,4}(?:the\s+)?$")
CITED = re.compile(r"\b(?:vide|under|by|in|see|read|refer\w*|cited|supersession|continuation|modification|notified|published|amended|issued|letter|earlier|said|with|and|to|of|from|upto|up to|till)\b[^\n]{0,70}$|(?:द्वारा|प्रसंग|के क्रम)[^\n]{0,50}$|संदर्भ[^\n]{0,110}$|\d\W{0,3}से\s[^\n]{0,12}$", re.I)
GOES_ON = re.compile(r"^\W{0,3}(?:की|का|के|में|से)\s|^\W{0,3}time\b|^[^\n]{0,45}(?:द्वारा|संदर्भ|के\s+क्रम|के\s+संबंध|के\s+माध्यम|के\s+बिन्दु|में\s+(?:निह|पूर्व|प्रका)|को\s+प्रका|के\s+संस|का\s+अंग्रे|के\s+अनु|\b(?:issued|notified|and|whereas|which|vide|has|was|were|had|under|regarding|published|for|by|as|is)\b)", re.I)  # after a day that is only cited
TOWN_DATED = re.compile(r"(?:(?:^|\n)\W{0,3}|\d\W{1,4}(?=[^\W\d_]{3,}\W{0,2},))(?!साधारण|असाधारण|राजपत्र|संख्या)[^\W\d_]{3,}(?:\s[^\W\d_]{3,})?\W{1,4}(?:\bdated?|\bdt|दिनांक|दिनाँक)\W{0,6}(?:[A-Z][a-z]+\W{1,3})?(?:the\s?)?$", re.I)
NOT_SHOWN = "The date of this paper is not clearly readable"
THREE_TIMES = 3  # a doubtful figure that is read the same way so often in one paper is no misreading
SLIP_DAYS = 31  # our day stands nowhere in the paper, and its own is this close: ours was a slip
NEAR_DAYS = 75  # a gazette prints a paper soon after its day; further away it is the day of another paper
EARLY = 1500  # letters of the first page in which a paper gives its own day


@dataclass(frozen=True)
class Printed:
    day: date
    role: str  # own | gazette | assent | cited | other
    page: int
    clear: bool
    words: str
    near: str = ""  # the lines before it: whose day is it?


def day_of(hit: re.Match[str]) -> date | None:
    kind = "" if hit["d"] else "2" if hit["d2"] else "3"
    d, m, y = hit["d" + kind], hit["m" + kind], hit["y" + kind]
    month = int(m) if m.isdigit() else MONTHS.get(m.lower()) or HINDI.get(m)
    try:
        return date(int(y) + (0 if len(y) == 4 else 2000 if int(y) < 50 else 1900), month or 0, int(d))
    except ValueError:
        return None


def _role(text: str, hit: re.Match[str], page: int, first: int) -> str:
    before = text[max(0, hit.start() - 90):hit.start()]
    start = text.rfind("\n", 0, hit.start()) + 1
    line = text[start:(text.find("\n", hit.end()) + 1 or len(text) + 1) - 1]
    if ASSENT.search(before):
        return "assent"
    if re.match(r"\W{0,3}को\s+राज्यप", text[hit.end():hit.end() + 20]):
        return "assent"
    if SIGNED.search(before) or BLOCK.search(before):
        return "other"
    if WEEKDAY.search(before) or GAZETTE.search(line[:160]):
        return "gazette"
    if HEAD.search(before):
        return "own"
    cited = CITED.search(text[start:hit.start()]) or GOES_ON.match(text[hit.end():hit.end() + 60])
    if page == first and hit.start() < EARLY and not cited and (DATED.search(before) or TOWN.search(before)) or TOWN_DATED.search(before) and not GOES_ON.match(text[hit.end():hit.end() + 60]):
        return "own"
    return "cited" if cited or DATED.search(before) else "other"


def printed(pages: Mapping[int, str]) -> list[Printed]:
    """All days in the first four and the last two pages, in the order of the paper."""
    numbers, out = sorted(pages), []
    for page in dict.fromkeys([*numbers[:4], *numbers[-2:]]):
        text, doubtful = _without_marks(pages[page])
        for hit in DAY.finditer(text):
            if (day := day_of(hit)) and 1880 <= day.year <= 2100:
                clear = not any(hit.start() <= at <= hit.end() for at in doubtful) and not BROKEN.search(text[max(0, hit.start() - 2):hit.end()])
                words = re.sub(r"\s+", " ", text[max(0, hit.start() - 60):hit.end() + 10])
                out.append(Printed(day, _role(text, hit, page, numbers[0]), page, clear, words, text[max(0, hit.start() - 260):hit.start()]))
    return out


def _without_marks(text: str) -> tuple[str, list[int]]:
    """The reader marks a doubtful figure "12 (unclear)-05 (unclear)-2026". The text without these marks, and where they stood: such a day is still read, but it proves nothing alone."""
    parts = re.split(r"\s?\(unclear\)", text)
    ends = list(accumulate(len(part) for part in parts))
    return "".join(parts), ends[:-1]


def _ours(one: Printed, page: str, law: str) -> bool:
    """Is this the day of the paper about our law, and not of its neighbour in the gazette?"""
    if re.search(r"[\u0900-\u097f]", one.near):
        return bool(OUR_OFFICES.search(one.near)) and not OTHER_OFFICES.search(one.near[-110:])
    words = {word for word in re.findall(r"[a-z]{3,}", law.lower())} - SMALL
    return not OTHER_OFFICES.search(one.near) and sum(word in page.lower() for word in words) >= 0.6 * len(words)


def _lost_a_figure(ours: date, own: date) -> bool:
    """The 14th in our list and "4 March" in a scan: the scan dropped a figure."""
    return (ours.year, ours.month) == (own.year, own.month) and len(str(own.day)) < len(str(ours.day)) and str(own.day) in str(ours.day)


def proof(day: date | None, pages: Mapping[int, str], today: date, law: str = "") -> tuple[str, date | None]:
    """How the paper proves this day (own, gazette, assent, cited, other, none), and the one own day the paper prints clearly, if it is another one."""
    found = [one for one in printed(pages) if one.day <= today]  # "2047" is a misread 2017
    times = Counter(one.day for one in found)
    own = [one for one in found if one.role == "own" and (one.clear or times[one.day] >= THREE_TIMES) and _ours(one, pages[one.page], law)]
    days = {one.day for one in own}
    roles = {one.role for one in found if one.day == day}
    how = next((role for role in ("own", "gazette", "other", "cited", "assent") if role in roles), "none")
    if len(days) != 1 or day in days or day and how == "none" and len(own) < 2 and _lost_a_figure(day, own[0].day):
        return how, None
    return how, own[0].day


def settle(day: date | None, pages: Mapping[int, str], today: date, law: str = "") -> tuple[date | None, str]:
    """The day that counts for a card, and what must be said about it. The paper's own day wins over the gazette's and the assent's; a day far away from ours is told, not taken."""
    how, own = proof(day, pages, today, law)
    if how == "own" or day is None:
        return day, ""
    if own and abs((day - own).days) <= {"gazette": NEAR_DAYS, "assent": NEAR_DAYS, "none": SLIP_DAYS}.get(how, -1):
        was = {"gazette": "the day of the gazette", "assent": "the day of the assent"}.get(how, "in the list, and stands nowhere in the paper")
        return own, f"Dated {own.isoformat()} as the paper itself says; {day.isoformat()} was {was}."
    if how == "none":
        return day, f"{NOT_SHOWN}: {day.isoformat()} comes from our list and is not proven" + (f"; the paper prints {own.isoformat()}." if own else ".")
    return day, ""

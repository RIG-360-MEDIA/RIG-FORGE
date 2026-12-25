"""What stands beside a rule and belongs to it: its provisos, its exceptions and what is forbidden there. A figure without them is only half the rule.

Read by code from the same piece of the paper, in the words of the page. The figure of a rule for somebody else is left out; a ban never is."""

from __future__ import annotations

import re
from unicodedata import normalize

from ..search.found import Hit
from ..search.looked import HIDDEN
from .check import _figures, _found, _plain, _sentences
from .fits import Case, fit

NEAR = 7  # so many sentences after a rule a ban is told even when it shares no word with it: "Blasting is prohibited" under a rule on digging
MOST, MOST_AROUND, LONGEST = 6, 8, 420  # lines that come along, lines that are looked at, and letters of one of them
_NUMBER = r"^\s*(?:[•▪●*–―—“-]\s*)?(?:(?:rule|clause|notes?|नियम|टिप्पणी)\s*:?\s*)?(?:\(?(?:\d+(?:\.\d+)*|[a-z]|[ivx]+|[क-ह])[.):]*(?:\([a-z\d]+\))*\s+)?"
# Leans on the sentence before it.
LEANS = re.compile(_NUMBER + r"(?:provided|exception|except\b|however|but\b|nothing in|notwithstanding|save\b|unless|प्रतिबन्ध|प्रतिबंध\s|परन्तु|परंतु|किन्तु|किंतु|लेकिन|बशर्ते|शर्त|अपवाद|सिवाय|यह\s+(?:भी\s+)?शर्त|तथापि|यद्यपि)", re.I)
# Goes on speaking of the thing in the sentence right before it.
GOES_ON = re.compile(_NUMBER + r"(?:such|it\b|they\b|these|the said|the same|note\b|where\b|if\b|in such|ऐस[ाेी]|उक्त|इसक|इनक|इसे|यदि|जहाँ|जहां|टिप्पणी|नोट)", re.I)
BANS = re.compile(r"\b(?:prohibited|forbidden|banned|not\s+(?:be\s+)?(?:permitted|permissible|allowed|allowable)|shall\s+not|should\s+not|must\s+not|may\s+not|cannot|can\s+not|not\s+to\s+be|in\s+no\s+case|under\s+no\s+circumstances?|disallowed|restricted\s+to)\b"
                  r"|\bno\s+[^.;|]{2,90}?\s(?:shall|should|will|may|is|are|can)\b|वर्जित|निषिद्ध|प्रतिबंधित|प्रतिबन्धित|अनुमति\s+नहीं|अनुमन्य\s+नहीं|नहीं|न\s+(?:होगा|होगी|होंगे|किया|की)|मना\s", re.I)
# "shall not be less than 1 m", "shall not exceed 2 m": a measure of its own, no ban.
MEASURE = re.compile(r"\bnot\s+(?:be\s+)?(?:exceed(?:ing)?|less|more|lower|higher|smaller|greater|wider|narrower|steeper|below|above)\b|(?:से\s+)?(?:कम|अधिक|ज़्यादा|ज्यादा)\s+(?:\S+\s+)?(?:नहीं|न\s)", re.I)
TIED = re.compile(r"^\W*[\d.]*\s*only\b|\b(?:unless|in\s+addition|additional(?:ly)?|further|except|subject\s+to|only\s+(?:if|when|for|after|where)|counted\s+(?:in|towards)|licen[cs]e|prior\s+(?:approval|permission|sanction)|no[- ]objection|condition(?:s|al)?|treated\s+as)\b|के\s+अधीन|तभी|अतिरिक्त|संलग्न|केवल|बिना|छोड़कर|के\s+सिवाय|अनुमति\s+(?:से|के|लेकर|लेना|आवश्यक)|अनापत्ति|शर्त|गिना\s+जाए", re.I)
CHANGES = re.compile(r"\bshall be (?:added|inserted|substituted|omitted|deleted|replaced)\b|namely\W*$", re.I)  # says how the text is changed, not what the rule is
_SMALL = frozenset("""the and for with from that this such any all every shall should must may will not than less more least most provided further however except unless where when which who whose into onto over under above below
upto between within also only other each same said there their these those have having has been being be are is was one two case per cent area plot plots building buildings minimum maximum permitted allowed required provide used
sq sqm mtr metre metres meter meters rule rules clause table note width height wide high size
में पर के की का को से और या तथा एवं है हैं होगा होगी होंगे किया जाएगा जाएगी जाएंगे नहीं यदि किसी भी तक अधिक कम न्यूनतम अधिकतम मीटर वर्ग लिए हेतु जो यह वह वे इस उस अनुमन्य भवन भवनों भूखंड भूखण्ड भूखंडों प्रत्येक परन्तु किन्तु सकेगा सकता सकती""".split())
_VERB = re.compile(r"\s(?:shall|should|must|may|will|is|are|can)\b", re.I)


def _stem(word: str) -> str:
    if re.match(r"[\u0900-\u097f]", word):
        return re.sub(r"(?:ियों|ओं|ों|ें|ाओं|ी|ा|े|ो|ि|ु|ू)$", "", word) if len(word) > 3 else word
    return re.sub(r"ies$", "y", re.sub(r"(?<=[a-z]{3})(?:es|s|ing|ed)$", "", word)) if len(word) > 3 else word


def _topic(text: str) -> set[str]:
    words = re.findall(r"[^\W\d_](?:[^\W\d_]|[\u0900-\u0963\u0970-\u097f\u200d])*", normalize("NFC", text).lower())
    return {_stem(word) for word in words if len(word) > 2 and word not in _SMALL}


def _shares(some: set[str], others: set[str]) -> bool:
    """One word in common, also in another form of it: "valid" and "validity"."""
    return bool(some & others) or any(len(short) >= (3 if re.match(r"[\u0900-\u097f]", short) else 5) and long.startswith(short)
                                      for one in some for other in others for short, long in [sorted((one, other), key=len)])


def _head(sentence: str) -> set[str]:
    """What the sentence speaks of: the words before its verb. A Hindi sentence names its thing first."""
    plain = re.sub(_NUMBER, "", sentence)
    if re.search(r"[\u0900-\u097f]", plain):
        return _topic(" ".join(plain.split()[:5]))
    return _topic(_VERB.split(plain, maxsplit=1)[0][-160:])


def _belongs(sentence: str, rule: set[str], head: set[str]) -> bool:
    """A ban speaks of the same thing, or of the same place ("in the side open space")."""
    mine, places = _head(sentence), [_topic(m[1]) for m in re.finditer(r"\b(?:in|within|on|over|into|from|above|below|under|of)\s+(?:the\s+|an?\s+|any\s+|such\s+)?([^,.;()]{3,45})", sentence, re.I)]
    if re.search(r"[\u0900-\u097f]", sentence):
        return _shares(_topic(sentence), head) or len(_topic(sentence) & rule) >= 2
    if re.search(r"\b(?:such|the said|these|this)\s+[a-z]", sentence[:60], re.I) and mine & rule:
        return True
    return bool(mine & head) or any(len(place & rule) >= 2 or place and place <= rule for place in places) or bool(mine) and mine <= rule


def beside(words: str, source: Hit, case: Case, told: str = "", question: str = "") -> list[str]:
    """The sentences of the same piece that surely belong to the rule in these words, in the order of the page. told: what the answer says already."""
    return [line for line, sure in stand_by(words, source, case, told, question) if sure][:MOST]


def stand_by(words: str, source: Hit, case: Case, told: str = "", question: str = "") -> list[tuple[str, bool]]:
    """Every sentence beside the rule that may belong to it, and whether that is sure. Which of the others belong, only a reader can say (companions.py)."""
    if source.origin != "law" or source.kind == "sum":
        return []
    body, at = source.body, _found(words, source.body)
    if at is None:
        return []
    lines = [line for line in _sentences(body)]
    there, place, spots = _plain(body), 0, []
    for line in lines:
        plain = _plain(line)
        start = there.find(plain, place) if plain else -1
        place = start + len(plain) if start >= 0 else place
        spots.append((start, place) if start >= 0 else (-1, -1))
    mine = [n for n, (start, end) in enumerate(spots) if start >= 0 and start < at[1] and end > at[0]]
    if not mine:
        return []
    rule = _topic(" ".join(lines[n] for n in mine)) | _topic(question)
    head = set().union(*(_topic(lines[n]) if re.search(r"[\u0900-\u097f]", lines[n]) else _head(lines[n]) for n in mine)) or rule
    head |= _topic(question) & _topic(" ".join(lines[n] for n in mine))  # "the lift": what is asked and what the rule speaks of
    taken, out = set(mine), {}
    prose = [n for n, line in enumerate(lines) if not line.lstrip().startswith("|")]  # a note under a table stands next to every row
    for n, line in enumerate(lines):
        after = sum(mine[-1] < k <= n for k in prose)  # so many sentences behind the rule
        if n in taken or HIDDEN in line or line.lstrip().startswith("|") or CHANGES.search(line) or len(re.sub(r"[\W\d_]+", "", line)) < 3:
            continue
        leans, bans = bool(LEANS.match(line)), bool(BANS.search(MEASURE.sub(" ", line)))
        close = n > mine[0] and (n - 1 in taken or after == 1)
        same = _belongs(line, rule, head)
        next_one = after == 1 and not re.match(r"\s*(?:\(?\d|\(\w{1,4}\))", line)
        next_one = next_one or 0 < after <= 2 and bool(TIED.search(line))
        sure = bool(next_one or GOES_ON.match(line) and close or leans and (close or same) or bans and (_shares(_topic(line), rule) or 0 < after <= NEAR) or same and (TIED.search(line) or (_shares(_head(line), head) or bool(_head(line)) and _head(line) <= rule) and 0 < after <= NEAR))
        if not sure and not 0 < after <= NEAR:
            continue
        if sure:
            taken.add(n)
        if fit(line, source, case).against and not (bans and not _figures(re.sub(_NUMBER, "", line))):
            continue
        out[" ".join(line.split())[:LONGEST]] = sure
    said = _plain(told)
    left = [line for line in out if _plain(re.sub(_NUMBER, "", line, flags=re.I)) not in said]

    kept = set(sorted(left, key=lambda line: (*_weight(line, rule), not out[line]))[:MOST_AROUND])
    return [(line, out[line]) for line in left if line in kept]


def _weight(line: str, rule: set[str]) -> tuple[bool, ...]:
    """The smaller, the more a reader needs it: first a ban on the very thing, then an exception or condition, then any other ban."""
    return not (forbids(line) and _shares(_topic(line), rule)), not (LEANS.match(line) or TIED.search(line)), not forbids(line)


def weight_of(line: str, rule_words: str, question: str) -> tuple[bool, ...]:
    return _weight(line, _topic(rule_words) | _topic(question))


def pointing(part_words: str, source: Hit, came: Hit, said: str, case: Case, question: str = "") -> list[str]:
    """The provisos and bans of another clause that points at this one: "Nothing in rule 12 shall apply to ..."."""
    number = re.search(r"\d+(?:\.\d+)*", said)
    rule, out = _topic(part_words) | _topic(question), []
    for line in _sentences(came.body):
        speaks = LEANS.match(line) or BANS.search(MEASURE.sub(" ", line)) or TIED.search(line)
        if line.lstrip().startswith("|") or not speaks or not (number and re.search(rf"(?<![\d.]){re.escape(number[0])}(?![\d])", line) or len(_topic(line) & rule) >= 3):
            continue
        if not fit(line, came, case).against:
            out.append(" ".join(line.split())[:LONGEST])
    return out[:2]


def forbids(sentence: str) -> bool:
    return bool(BANS.search(MEASURE.sub(" ", sentence)))



"""What does a passage point at? "as per Table 7", "in Annexure III", "subject to rule 12": the pointer is kept with its words, and every place it can mean."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from .anchors import TITLED, Anchors, Piece, Place
from .labels import KIND_OF, Label, mentions, titles_in

LAW = r"(?:Act|Rules?|Regulations?|Code|Bye-?\s?laws?|Ordinance|Policy|Adhiniyam|Sanhita|Notification|Order|Master Plan|Standards?|NBC|ECBC|ECSBC|अधिनियम|नियमावली|संहिता)"
OWN = re.compile(r"^[\s,)\]]*(?:of|to|in|under|with|के|की|का)?\s*(?:the\s+)?(?:these|this|present|above|इस|इन)\b", re.I)
SAID = re.compile(r"^[\s,)\]]*(?:(?:of|to|in|under)\s+)?(?:the\s+)?(?:said|principal|main|parent|original|existing|मूल|उक्त)\b[^.;\n]{0,40}?" + LAW, re.I)
THAT_ACT = re.compile(r"^[\s,)\]]*(?:of|to|in|under)\s+(?:that|the\s+(?:said|aforesaid))\s+(?:Act|Adhiniyam|Code|Sanhita|Ordinance)\b", re.I)  # inside an Act: the one it has just quoted
OTHER = re.compile(r"^[\s,)\]]*(?:(?:of|to|in|under|from)\s+)(?:the\s+)?(?P<law>(?-i:[A-Z\d])[^.;:\n]{0,110}?\b" + LAW + r"\b(?:[\s,]*(?:19|20)\d\d)?)", re.I)
OTHER_HINDI = re.compile(r"^[^।;:\n]{0,60}(?:अधिनियम|संहिता)")
STANDARD = re.compile(r"^[^.;\n]{0,60}\b(?:NBC|NFPA|IBC|National Building Code|IS[\s:-]*\d{3,5}|ECBC|SP[\s:-]*7|G\.?O\.?\s?Ms)\b", re.I)
STANDARD_BEFORE = re.compile(r"\b(?:NBC|NFPA|IBC|National Building Code|IS[\s:-]*\d{3,5}|of the Act|ECBC|G\.?O\.?\s?Ms)\b[^;\n]{0,70}$", re.I)
LAW_BEFORE = re.compile(r"\b(?:Act|Code|Sanhita)[\s,]*(?:19|20)\d\d[^.;\n]{0,25}$|अधिनियम[^।\n]{0,30}$")
POINTS = re.compile(
    r"(?:as per|as in|given in|given (?:at|under)|specified (?:in|under|at)|prescribed (?:in|under|at|by)|shown in|see|refer(?:red)?(?: to)?(?: in)?|refers|under|in accordance with|according to|mentioned (?:in|under|at)|laid down in|"
    r"subject to|provisions? (?:of|in|under|contained in)|set out in|contained in|provided (?:in|under)|required (?:by|under)|requirements? of|governed by|comply with|conform to|per|stated in|stipulated in|permitted (?:by|under|in)|"
    r"defined in|listed in|by virtue of|pursuant to|detailed in|indicated in|notwithstanding|\(\s*(?:vide)?|vide|देखिये|देखिए|देखें)\s*(?:the\s+)?(?:provisions? of\s+)?(?:the\s+)?(?:said\s+)?(?:requirements? of\s+)?(?:above\s+)?$", re.I)
POINTS_HINDI = re.compile(r"^[\s()\d०-९.,कखगघ-]{0,25}(?:के|की|में|का|से)?\s*(?:अनुसार|अन्तर्गत|अंतर्गत|अधीन|प्रावधान|उपबन्ध|उपबंध|देखिये|देखिए|देखें|यथा|वर्णित|निर्धारित|उल्लिखित|विहित)")
CHANGES = re.compile(r"^[^.\n]{0,160}?(?:shall be (?:substituted|inserted|omitted|deleted|added|replaced)|(?:is|are) (?:hereby )?(?:substituted|inserted|omitted|deleted|replaced))", re.I)
CELL = re.compile(r"(?:^|\|)[\s'\"(\[]*$")  # a cell of its own in a list of annexures
SECTION = re.compile(r"^(?:sections?|धारा)$", re.I)
RULES = re.compile(r"^(?:rules?|नियम)$", re.I)

NEAR = 12  # pieces


@dataclass(frozen=True)
class Pointer:
    said: str
    label: Label
    law: str = ""  # the other law it stands in; "the main rule" for the rule a change belongs to


def _other(text: str, mention, own_act: bool, change: bool) -> str:
    after, before = text[mention.end:mention.end + 160], text[max(0, mention.start - 90):mention.start]
    after = re.sub(r"^\s*(?:\(\s*\w{1,4}\s*\)\s*)+", "", after)
    if OWN.match(after):
        return ""
    if own_act and THAT_ACT.match(after):
        return "another law"
    if SAID.match(after):
        return "the main rule" if change else "" if not re.match(r"[^.;\n]{0,60}\b(?:Act|अधिनियम)\b", after) or own_act else "the Act"
    if other := OTHER.match(after):
        return re.sub(r"\s+", " ", other["law"])
    if STANDARD.match(after) or STANDARD_BEFORE.search(before):
        return "a national standard"
    if LAW_BEFORE.search(before) or KIND_OF["clause"].match(mention.word) and OTHER_HINDI.match(after) and not own_act:
        return "another law"
    if SECTION.match(mention.word) and not own_act:
        return "the Act"
    if RULES.match(mention.word) and own_act:
        return "another law"
    return ""


def pointers(piece: Piece, *, own_act: bool = False, change: bool = False) -> list[Pointer]:
    """own_act: the paper is itself an Act, so "section 12" is its own. change: the paper alters another one, so "the principal rules" are that one."""
    text, out = piece.body, {}
    lines = {start for _, start in titles_in(text, TITLED)}
    heads = [label for label, _ in titles_in(f"{piece.heading.split(' > ')[-1]}\n{piece.title}\n{text[:200]}", TITLED)]
    for one in mentions(text):
        clause = one.label.kind == "clause"
        line = text.rfind("\n", 0, one.start) + 1
        if clause:
            before = text[max(0, one.start - 70):one.start]
            hindi = bool(re.match(r"[ऀ-ॿ]", one.word))
            if re.search(r"(?:sub|उप)\s*-?\s?$", before, re.I) or not (POINTS_HINDI.match(text[one.end:one.end + 80]) if hindi else POINTS.search(before)):
                continue
        elif line in lines and one.start - line < 14 or one.label in heads or CELL.search(text[line:one.start]) and re.match(r"[\s'\")]*(?:\||$)", text[one.end:one.end + 12]):
            continue  # the title of the thing itself
        if change and CHANGES.match(text[one.end:]):
            continue  # what a change alters is kept as a tie, not as a pointer
        out.setdefault(str(one.label), Pointer(one.said, one.label, _other(text, one, own_act, change)))
    return list(out.values())


def targets(piece: Piece, label: Label, there: Anchors) -> list[Place]:
    """Every place of the label, the nearest first. A passage never points at itself. "Rule 12" is not line 12 of a far-off form."""
    places = [place for place in there.find(label, (piece.id,)) if not place.inside or abs(place.seq - piece.seq) <= NEAR]
    return sorted(places, key=lambda place: (place.inside, abs(place.seq - piece.seq)))

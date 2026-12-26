"""Rules that are made for one kind of project or area only, and the words by which a question asks for them."""

from __future__ import annotations

import re

from .found import Hit

# name for the reader, words in the title of a paper, a chapter or a table, and the words of a question that asks for it
SCHEMES: tuple[tuple[str, re.Pattern[str], re.Pattern[str]], ...] = tuple((name, re.compile(title, re.I), re.compile(asked, re.I)) for name, title, asked in (
    ("transit zone (TOD)", r"transit.oriented|\btod\b|metro influence|influence zone|पारगमन|मेट्रो (?:कॉरिडोर|प्रभाव)", r"transit|\btod\b|metro|station|corridor|influence zone|मेट्रो|पारगमन"),
    ("affordable or slum housing", r"affordable|slum|\bews\b|economically weaker|किफ़?ायती|pradhan mantri|\bpmay\b|rehabilitation scheme|मलिन बस्ती", r"affordable|slum|\bews\b|\blig\b|weaker|low.income|pradhan mantri|\bpmay\b|awas|मलिन"),
    ("townships", r"\btownships?\b|टाउनशिप", r"township|टाउनशिप"),
    ("cinemas", r"cinema|multiplex", r"cinema|multiplex|theat(?:re|er)|film|सिनेमा"),
    ("farm houses", r"farm.?house|फार्म", r"farm|फार्म"),
    ("tourism projects", r"touris[mt]|resort|home.?stay", r"touris[mt]|resort|hotel|home.?stay|camp"),
    ("IT and electronics", r"information technology|\bi\.?t\.? (?:park|policy|sector)|electronics|data cent(?:re|er)", r"\bIT\b|information technology|software|electronics|data cent(?:re|er)"),
    ("regularising what is already built", r"compounding|regulari[sz]ation|unauthori[sz]ed|deviations?|शमन", r"compound|regulari[sz]|unauthori[sz]ed|illegal|deviat|कम्पाउंड|कंपाउंड|without (?:permission|approval|sanction)|violat|already built|शमन|अवैध"),
    ("land pooling and town planning schemes", r"land pooling|town planning scheme", r"pooling|scheme"),
    ("mobile towers", r"telecom|mobile tower|communication tower", r"telecom|mobile|tower|antenna"),
    ("signs and hoardings", r"advertis|hoarding|signage", r"advertis|hoarding|sign|board"),
    ("old town or built-up core areas", r"core area|congested area|walled city|old city|inner city|gaothan|\babadi\b|lal dora|old built.?up|पुराना शहर|पुराने? नगर क्षेत्र", r"core|congested|walled|old (?:city|town)|inner city|gaothan|abadi|lal dora|पुरान\S* (?:शहर|नगर|बस्ती|आबादी)|घनी"),
    ("heritage areas", r"heritage|conservation area|protected monument|धरोहर", r"heritage|conservation|monument|protected|old building|धरोहर"),
    ("the coast (CRZ)", r"\bcrz\b|coastal regulation", r"\bcrz\b|coast|beach|sea\b"),
    ("disabled people", r"disab(?:led|ilit)|differently.abled|barrier.free|divyang|दिव्यांग|विकलांग", r"disab|differently|barrier|divyang|wheel.?chair|ramp|handicap|दिव्यांग|विकलांग"),
    ("floors built with bought rights (TDR)", r"\btdrs?\b|transfer(?:able|red|ring)?\s+(?:of\s+)?development\s+rights?|विकास\s+अधिकार", r"\btdrs?\b|development rights?|विकास\s+अधिकार"),
    ("green buildings", r"green building\w* (?:incentive|rating|certif)|incentives? for green|\bigbc\b|\bgriha\b", r"green|igbc|griha|leed|incentive"),
    ("rural areas", r"\brural\b|gram panchayat|village|ग्रामीण|ग्राम पंचायत", r"rural|panchayat|village|gaon|ग्राम|गाँव|गांव"),
    ("land of a state industrial corporation", r"\b(?:riico|midc|wbiidc|psiec|hsiidc|upsida|siidcul)\b|\b(?:state|maharashtra|uttar pradesh|uttarakhand|uttarakhand general|haryana|west bengal) industrial (?:area )?development\b",
     r"\b(?:riico|midc|wbiidc|psiec|hsiidc|upsida|siidcul|noida|gida|yeida|upeida)\b|industr|factor|warehouse|godown|manufactur|workshop|औद्योगिक|कारखान|इंडस्ट्र|रीको|[फ\u095e]\u093c?ैक्ट|karkhan"),
    ("industrial plots", r"industrial (?:plots?|areas?|estates?|parks?)|औद्योगिक (?:क्षेत्र|आस्थान)", r"industr|factor|warehouse|godown|manufactur|workshop|औद्योगिक|कारखान|इंडस्ट्र|[फ\u095e]\u093c?ैक्ट|karkhan"),
))
BOTH = {"rural areas": re.compile(r"municipal|\burban|\btowns?\b|corporation|नगर", re.I)}  # a rule for towns and villages alike is no special one
LISTS = 3  # a heading that names so many kinds is a list, not a rule for one of them


def scheme_named(text: str, asked: str) -> str:
    """The kind of project a text is made for, when the question does not speak of it."""
    named = [(name, words) for name, title, words in SCHEMES if title.search(text) and not (name in BOTH and BOTH[name].search(text))]
    if not named or len(named) >= LISTS or any(words.search(asked) for _, words in named):
        return ""
    return named[0][0]


def of_a_scheme(source: Hit, near: str, asked: str, columns: str = "") -> str:
    """columns: the headings of the columns in which the figure stands; what the other columns are made for says nothing about it. near: the sentence above and the headings that belong to this rule. The words of the rule itself make no scheme: they may only speak of one."""
    return scheme_named(f"{near}\n{columns}\n{source.body.split('|')[0][:300] if source.kind == 'table' else ''}", asked) or scheme_named(source.paper, asked)

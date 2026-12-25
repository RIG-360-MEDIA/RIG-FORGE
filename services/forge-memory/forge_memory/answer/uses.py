"""What a building is used for, in the words of questions and of rule books. A wider word holds the narrower ones under it."""

from __future__ import annotations

import re
from unicodedata import normalize

# name: (the wider groups it belongs to, the words for it)
USES: dict[str, tuple[tuple[str, ...], str]] = {
    "residential": ((), r"residential|residences?|dwellings?|resident(?=ial)|housing|awasiya|रिहायशी|आवासीय|निवास|आवास"),
    "house": (("residential",), r"houses?|single (?:dwellings?|residential buildings?)|bungalows?|villas?|homes?|cottages?(?! indus)|single[- ]family|independent (?:floors?|house)|duplex(?:es)?|makaan|makan|ghar|kothi|मकान|घर|कोठी|एकल परिवार|एकल आवास\w*|एकल आवासीय"),
    "row house": (("house",), r"row[- ]?(?:type )?hous(?:es|ing|e)|semi[- ]?detached|terraced? hous(?:es|e)|रो हाउस"),
    "group housing": (("residential",), r"group[- ]hous(?:ing|es)|apartments?(?: blocks?)?|flats?(?! (?:roof|slab|terrace|rate|land|site|ground))|फ्लैट\w*|फ़्लैट\w*|multi[- ]?family|cooperative housing|condominiums?|housing societ(?:y|ies)|ग्रुप हाउसिंग|समूह आवास|बहु\s?परिवार|अपार्टमेंट"),
    "farm house": (("residential",), r"farm[- ]?hous(?:es|e)|फार्म हाउस|फ़ार्म हाउस"),
    "hostel": (("residential", "institutional"), r"hostels?|dormitor(?:y|ies)|dharamsh?alas?|old[- ]age homes?|orphanages?|छात्रावास|धर्मशाला"),
    "hotel": (("commercial", "residential"), r"hotels?|motels?|lodg(?:e|es|ing houses?)|guest[- ]?houses?|resorts?|home[- ]?stays?|होटल|गेस्ट हाउस|लॉज"),
    "commercial": ((), r"commercial|business|trade|वाणिज्यिक|व्यावसायिक|व्यवसायिक|वाणिज्य"),
    "mercantile": (("commercial",), r"mercantile|retail|markets?|malls?|shopping[- ](?:complex(?:es)?|centres?|centers?|malls?)|departmental stores?|showrooms?|बाजार|बाज़ार|मॉल"),
    "shop": (("mercantile",), r"shops?|dukaa?n|दुकान(?:ें|ों)?"),
    "office": (("commercial",), r"(?<!our )(?<!the )offices?(?! files?| of | order| hours| memo)|corporate|banks?|कार्यालय(?! आदेश)|दफ़्तर|दफ्तर"),
    "restaurant": (("commercial", "assembly"), r"restaurants?|cafes?|eating (?:houses?|places?)|canteens?|food courts?|रेस्तराँ|रेस्टोरेंट|भोजनालय"),
    "fuel station": (("commercial", "hazardous"), r"petrol pumps?|fuel (?:stations?|pumps?)|filling(?:[- ]cum[- ]service)? stations?|gas stations?|cng stations?|पेट्रोल पंप|पेट्रोल पम्प"),
    "public": ((), r"public (?:and |& |/ ?)?semi[- ]?public|public buildings?|government buildings?|सार्वजनिक|अर्ध\s?सार्वजनिक"),
    "institutional": (("public",), r"institution(?:al|s)?|संस्थागत|संस्थान"),
    "educational": (("institutional",), r"education(?:al)?|शैक्षणिक|शैक्षिक|शिक्षा"),
    "school": (("educational",), r"(?:play|nursery|primary|high|secondary)?[- ]?schools?|kindergartens?|creches?|विद्यालय|स्कूल|पाठशाला"),
    "college": (("educational",), r"colleges?|universit(?:y|ies)|coaching(?: centres?| centers?| institutes?)?|polytechnics?|महाविद्यालय|विश्वविद्यालय|कॉलेज|कोचिंग"),
    "medical": (("institutional",), r"medical|health ?care|health (?:centres?|centers?|facilit(?:y|ies))|चिकित्सा|स्वास्थ्य"),
    "hospital": (("medical",), r"hospitals?|nursing homes?|maternity homes?|sanatori(?:a|um)|aspa?taa?l|अस्पताल|नर्सिंग होम"),
    "clinic": (("medical",), r"clinics?|dispensar(?:y|ies)|diagnostic (?:centres?|centers?)|patholog(?:y|ical)|क्लिनिक|औषधालय"),
    "assembly": (("public",), r"assembly(?! of| point)|auditori(?:um|a|ums)|convention (?:centres?|centers?|halls?)|community (?:halls?|centres?|centers?)|exhibition halls?|stadi(?:um|a|ums)|सभा भवन|सभागार|सामुदायिक"),
    "marriage hall": (("assembly", "commercial"), r"marriage (?:halls?|gardens?|homes?|lawns?|palaces?)|banquet(?: halls?)?|kalyana? mand[ap]+a(?:m|ms|s)?|wedding halls?|function halls?|barat ghar|विवाह (?:भवन|घर|स्थल)|बारात घर|मैरिज"),
    "cinema": (("assembly", "commercial"), r"cinemas?(?: halls?)?|theat(?:re|er)s?|multiplex(?:es)?|सिनेमा|मल्टीप्लेक्स"),
    "religious": (("assembly",), r"religious|temples?|mosques?|church(?:es)?|gurudwaras?|places? of worship|धार्मिक|मंदिर|मस्जिद|गुरुद्वारा"),
    "industrial": ((), r"industr(?:y|ies|ial)|manufacturing|औद्योगिक|उद्योग"),
    "factory": (("industrial",), r"factor(?:y|ies)|workshops?|sheds? for (?:manufactur|industr)\w*|कारख़?ाना|कारखाने|फैक्ट्री|फ़ैक्टरी"),
    "it building": (("industrial", "commercial"), r"it (?:parks?|buildings?|units?|compan(?:y|ies))|information technology|software (?:parks?|units?)|data cent(?:re|er)s?|आईटी"),
    "storage": (("industrial", "commercial"), r"storage(?! tanks?| of water| capacity)|warehous(?:es|ing|e)|godowns?|cold stor(?:e|es|ages?)|logistics?(?: parks?)?|गोदाम|(?:भंडारण|भण्डारण) (?:गृह|भवन)|वेयरहाउस"),
    "hazardous": (("industrial",), r"hazardous|explosives?|ख़?तरनाक|परिसंकटमय"),
    "mixed use": ((), r"mixed(?:[- ](?:land)?[- ]?use|[- ]occupanc(?:y|ies))|मिश्रित"),
}
_WORDS = {name: re.compile(rf"(?<![\w-])(?:{words})(?![\w])", re.I) for name, (_, words) in USES.items()}
ZONE = re.compile(r"\b(residential|commercial|industrial|agricultur(?:e|al)|green(?: belt)?|public(?: (?:and|&) semi[- ]?public)?|institutional|recreational|mixed(?:[- ]use)?|special)"
                  r"(?:\s+use)?\s*[- ]?\s*(zones?|areas?|colon(?:y|ies)|sectors?|localit(?:y|ies)|estates?|belts?)\b|(आवासीय|वाणिज्यिक|औद्योगिक|कृषि|हरित)\s+(?:उपयोग\s+)?(?:क्षेत्र|परिक्षेत्र|जोन|ज़ोन)", re.I)
NOT_THESE = re.compile(r"\b(?:other than|except(?:ing)?(?: for| in case of)?|excluding|non)[\s-]+(?:the |for |a |an )?([^.;|()\n]{3,60})|([^\s.;|]+(?:\s+[^\s.;|]+){0,2})\s+(?:को छोड़कर|के अतिरिक्त|के अलावा|से भिन्न)|\bगैर[\s-]+(\S+)", re.I)
HINDI_ZONE = {"आवासीय": "residential", "वाणिज्यिक": "commercial", "औद्योगिक": "industrial", "कृषि": "agriculture", "हरित": "green"}


def uses_in(text: str) -> frozenset[str]:
    """The uses that a text names. The name of a zone is no use: a shop may stand in a residential zone."""
    plain = re.sub(r"\bresidential\s+(?=(?:houses?|flats?|apartments?|hostels?|hotels?|bungalows?)\b)", "", ZONE.sub(" ; ", normalize("NFC", text)), flags=re.I)
    found = {name for name, words in _WORDS.items() if words.search(plain)}
    found -= {"house"} if {"farm house", "row house"} & found and not re.search(r"(?<!farm )(?<!farm-)(?<!row )(?<!row-)\bhouses?\b|\bhomes?\b|makaa?n|ghar|मकान", plain, re.I) else set()
    found -= {"house"} if re.search(r"guest[- ]?house|nursing home|old[- ]age home|marriage home|maternity home|eating house", plain, re.I) and not re.search(
        r"(?<!guest )(?<!guest-)(?<!eating )\bhouses?\b|(?<!nursing )(?<!age )(?<!marriage )(?<!maternity )\bhomes?\b", plain, re.I) else set()
    found -= {"residential"} if found & {"group housing", "row house"} and not re.search(r"residen|आवासीय|रिहायशी", plain, re.I) else set()  # "group housing" is no word for every home
    return frozenset(found)


def without_wider(uses: frozenset[str]) -> frozenset[str]:
    """ "A residential building, a flat" means the flat: the wider word says nothing more."""
    return frozenset(use for use in uses if not any(use in wider(other) for other in uses if other != use))


def wider(use: str) -> frozenset[str]:
    """Every group that holds this use."""
    found: set[str] = set()
    todo = list(USES[use][0])
    while todo:
        one = todo.pop()
        if one not in found:
            found.add(one)
            todo += USES[one][0]
    return frozenset(found)


def left_out(text: str) -> frozenset[str]:
    """The uses that a rule takes out: "other than residential", "non-residential"."""
    return frozenset(use for m in NOT_THESE.finditer(text) for use in uses_in(m[1] or m[2] or m[3] or ""))


def for_uses(text: str) -> tuple[frozenset[str], frozenset[str]]:
    """The uses a rule is made for, and those it leaves out."""
    return uses_in(NOT_THESE.sub(" ; ", text)), left_out(text)


def zones_in(text: str) -> frozenset[str]:
    return frozenset(HINDI_ZONE.get(m[3], "") if m[3] else re.split(r"[\s-]", m[1].lower())[0].replace("agricultural", "agriculture") for m in ZONE.finditer(text)
                     if m[3] or not re.match(r"areas?|colon|localit|sector", m[2], re.I) or m[1][0].isupper()) - {"special"}


def suits(asked: frozenset[str], rule: frozenset[str], out: frozenset[str] = frozenset()) -> str:
    """Does a rule for these uses count for what is asked? "yes", "no", or "narrower": it counts for a part of what was asked only."""
    if not asked:
        return "yes" if not rule and not out else "narrower"
    if out and all(({use} | wider(use)) & out for use in asked):
        return "no"
    if not rule or any(({use} | wider(use)) & rule for use in asked):
        return "yes"
    if any(wider(use) & asked for use in rule):
        return "narrower"
    if "mixed use" in rule and len(asked) > 1 or "mixed use" in asked:
        return "narrower"
    return "no"

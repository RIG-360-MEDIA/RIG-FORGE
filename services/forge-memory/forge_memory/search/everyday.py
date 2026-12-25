"""Everyday Hindi in the English words of a building rule, whatever the spelling and in either alphabet. Only a help for a quick first search:
no answer is made from it. The words of the rules themselves come from our own Hindi papers, which often give the English word in brackets."""

from __future__ import annotations

import re

# English words of a rule: everyday words, then the words of Hindi rulebooks. One spelling is enough, sound_of() finds the others. "x*": any ending.
_WORDS: dict[str, str] = {
    "setback open space": "सेटबैक, सेट बैक, खुली जगह, खुला स्थान, खुला स्थल, खुला क्षेत्र, खाली जगह, जगह छोड़*, छोड़नी, छोड़ना, खुली छोड़*, खाली छोड़*, हटकर, दूरी",
    "front": "सामने, आगे, अग्र, फ्रंट",
    "rear": "पीछे, पिछला, पिछली, पिछवाड़ा, पश्च, पृष्ठ",
    "side": "बगल, साइड, पार्श्व, किनारे, आजू बाजू",
    "height": "ऊंचाई, ऊंचा, ऊंची, ऊंचे, uchai, uncha, हाइट",
    "width": "चौड़ाई, चौड़ा, चौड़ी, चौड़े, विड्थ",
    "length": "लंबाई, लंबा, लंबी, लंबे",
    "depth": "गहराई, गहरा, गहरी",
    "area": "क्षेत्रफल, एरिया, रकबा",
    "floor area ratio FAR FSI": "एफएआर, एफ ए आर, एफएसआई, तल क्षेत्र अनुपात, फर्श क्षेत्र अनुपात, फ्लोर एरिया रेशियो, far, fsi",
    "ground coverage": "भू आच्छादन, आच्छादन, कवरेज, कवर, कितने हिस्से, ढक*",
    "parking car space": "पार्किंग, गाड़ी, गाड़ियां, गाड़ियों, कार, कारें, वाहन, स्कूटर, बाइक",
    "basement": "तहखाना, तहखाने, बेसमेंट, तलघर",
    "staircase": "सीढ़ी, सीढ़ियां, सीढ़ियों, ज़ीना, जीने, सोपान",
    "tread riser": "पायदान, सीढ़ी की चौड़ाई, सीढ़ी की ऊंचाई",
    "ramp slope": "रैंप, रेम्प, ढलान, ढाल",
    "lift": "लिफ्ट",
    "corridor passage": "गलियारा, गलियारे, कॉरिडोर, बरामदा",
    "exit doorway": "निकास, बाहर निकल*, दरवाजा, दरवाजे, द्वार",
    "fire safety": "आग, अग्नि, अग्निशमन, फायर, दमकल",
    "no objection certificate": "noc, एनओसी, अनापत्ति",
    "balcony projection": "बालकनी, छज्जा, छज्जे, प्रक्षेप, बाहर निकला*",
    "parapet railing": "मुंडेर, रेलिंग, पैरापेट",
    "boundary wall compound wall": "चारदीवारी, चहारदीवारी, बाउंड्री, कंपाउंड, परिसर की दीवार",
    "gate": "गेट, फाटक",
    "courtyard": "आंगन, चौक",
    "ventilation window opening": "हवा, खिड़की, khirki, खिड़कियां, रोशनी, वेंटिलेशन, रोशनदान, संवातन, वायु संचार",
    "shaft": "शाफ्ट, डक्ट",
    "water closet toilet bathroom": "शौचालय, टॉयलेट, बाथरूम, स्नानघर, स्नानागार, मूत्रालय, लैट्रिन",
    "kitchen": "रसोई, किचन",
    "habitable room": "कमरा, कमरे, कमरों, कक्ष, बेडरूम",
    "store room": "भंडार, स्टोर",
    "storey floor": "मंजिल, मंजिला, मंजिलें, तल, फ्लोर, माला, माले",
    "stilt floor": "स्टिल्ट",
    "mezzanine loft": "मेजेनाइन, बीच का तल, मचान, लाफ्ट, दुछत्ती",
    "plinth": "कुर्सी, प्लिंथ",
    "roof terrace": "छत, टैरेस",
    "plot": "प्लॉट, भूखंड, जमीन",
    "minimum plot size": "छोटा प्लॉट, छोटे प्लॉट, सबसे छोटा",
    "corner plot": "कोने का, कोने वाला, कार्नर",
    "road width street": "सड़क, sarak, रोड, गली, रास्ता, मार्ग",
    "building permit": "नक्शा, नक्शे, परमिट, इजाजत, अनुमति, मंजूरी, परमिशन, अनुज्ञा, स्वीकृति, पास कर*",
    "no permit necessary works": "बिना परमिशन, बिना अनुमति, बिना इजाजत, बिना नक्शा, बिना नक्शे",
    "application documents": "आवेदन, अर्जी, कागज, कागजात, दस्तावेज, जमा कर*",
    "days time limit": "कितने दिन, दिनों में, कितना समय",
    "validity period renewal": "वैध, वैधता, वैलिड, कब तक, कितने साल, नवीनीकरण, रिन्यू",
    "fee charges": "फीस, शुल्क, कितना पैसा, कितने पैसे, चार्ज, खर्चा",
    "penalty unauthorised construction": "जुर्माना, दंड, पेनल्टी, अवैध, गैरकानूनी, शमन",
    "deviation tolerance": "फेरबदल, बदलाव, विचलन",
    "completion certificate": "पूर्णता, कम्प्लीशन, काम पूरा",
    "occupancy certificate": "अधिवास, अधिभोग, ऑक्यूपेंसी, रहना शुरू",
    "architect engineer": "आर्किटेक्ट, वास्तुविद, इंजीनियर, अभियंता, तकनीकीविद",
    "structural safety earthquake": "भूकंप, संरचना, मजबूती",
    "rain water harvesting": "वर्षा जल, बारिश, बरसात, रेन वाटर",
    "waste water recycling": "गंदा पानी, अपशिष्ट जल, रिसाइकल",
    "trees plantation green": "पेड़, पौधे, वृक्ष, हरियाली, हरित क्षेत्र",
    "solar energy": "सौर, सोलर",
    "electric line distance": "बिजली, हाईटेंशन",
    "river lake nala distance": "नदी, तालाब, नाला, नाले",
    "shop commercial": "दुकान, दुकानें, दुकानों, व्यावसायिक, वाणिज्यिक, मॉल, बाजार, दफ्तर",
    "school educational": "स्कूल, विद्यालय, कॉलेज, शैक्षणिक, कोचिंग",
    "hospital": "अस्पताल, हॉस्पिटल, नर्सिंग होम, चिकित्सालय",
    "hotel": "होटल, धर्मशाला, गेस्ट हाउस, लॉज",
    "assembly marriage hall cinema": "शादी, बारात घर, मैरिज हॉल, सिनेमा, सभा",
    "petrol pump fuel station": "पेट्रोल",
    "industrial factory": "कारखाना, कारखाने, फैक्ट्री, उद्योग, औद्योगिक, गोदाम",
    "farm house agricultural": "फार्म हाउस, खेत, कृषि",
    "residential dwelling": "मकान, घर, आवासीय, रिहायशी",
    "group housing apartment": "फ्लैट, फ्लैटों, अपार्टमेंट, सोसायटी, समूह आवास",
    "high rise building": "बहुमंजिला, ऊंची इमारत, हाई राइज",
    "affordable economically weaker section": "गरीब, सस्ते मकान, कमजोर वर्ग",
    "accessible disabled persons": "विकलांग, दिव्यांग, व्हीलचेयर, बुजुर्ग",
    "women feeding room creche": "महिला, दूध पिला*, शिशु",
    "well borewell water supply": "कुआं, बोरवेल, पेयजल",
    "water tank": "पानी की टंकी, टंकी",
    "septic tank sewage": "सेप्टिक, सीवर, नाली, सीवेज",
    "swimming pool": "स्विमिंग पूल",
    "garbage solid waste": "कूड़ा, कचरा",
    "minimum": "कम से कम, न्यूनतम, मिनिमम",
    "maximum": "ज्यादा से ज्यादा, अधिकतम, मैक्सिमम, कितनी तक, कितना तक",
    "existing building addition alteration": "पुराना, पुरानी, पुराने, मरम्मत, बढ़ाना, ऊपर बना*",
    "subdivision layout": "बंटवारा, कॉलोनी, ले आउट, उपविभाजन, विन्यास",
    "road widening surrender of land": "सड़क चौड़ी, सड़क विस्तार, चौड़ीकरण",
    "transferable development rights TDR": "टीडीआर",
    "heritage": "धरोहर, विरासत, हेरिटेज",
    "airport": "हवाई अड्डा, एयरपोर्ट",
}
_VOWELS = dict(zip("अआइईउऊऋएऐओऔऑऍाििीुूृेैोौॉॅ", "a a i i u u ri e e o o o e a i i i u u ri e e o o o e".split(), strict=True))
_LETTERS = dict(zip("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ", "k k g g n c c j j n t t d d n t t d d n p f b b m y r l v s s s h l".split(), strict=True))
_NUKTA = {"\u0958": "क", "\u0959": "ख", "\u095a": "ग", "\u095b": "ज", "\u095c": "ड", "\u095d": "ढ", "\u095e": "फ", "\u093c": ""}
_ROMAN = tuple((re.compile(old), new) for old, new in (
    (r"ksh|x", "ks"), (r"chh?", "c"), (r"ph", "f"), (r"(?<=[kgjtdbs])h", ""), (r"w", "v"), (r"z", "j"), (r"q", "k"), (r"ck", "k"), (r"(?<=[aeiou])y(?=i)", "")))
_SOUNDS = tuple((re.compile(old), new) for old, new in (
    (r"m(?=[pbf])", "n"), (r"(.)\1+", r"\1"), (r"a[iy](?![aeiou])|ei", "e"), (r"a[uv](?=[^aeiou])|ou", "o"), (r"ee", "i"), (r"(?<=[^aeiou])a(?=[^aeiou])", "")))
_LITTLE = frozenset("कर kar पर par के ke का ka की ki".split())  # "do", "on", "of": they sound like words of a rule and stand in every question
_WORD = re.compile(r"[a-z]+|[\u0900-\u0963\u0970-\u097f]+")


def sound_of(word: str) -> str:
    """One key for the ways a word is typed: chaudai, chodai, चौड़ाई and चौडाई are one. The short a is not written in Hindi letters, so it does not count."""
    word = word.lower()
    for letter, plain in _NUKTA.items():
        word = word.replace(letter, plain)
    if word[:1] >= "\u0900":
        word = "".join(_VOWELS.get(c) or _LETTERS.get(c) or ("n" if c in "ंँ" else "") for c in word)
    else:
        for old, new in (("ee", "i"), ("oo", "u"), ("ow", "o")):
            word = word.replace(old, new)
        for pattern, new in _ROMAN:
            word = pattern.sub(new, word)
    for pattern, new in _SOUNDS:
        word = pattern.sub(new, word)
    return word


def _bones(sound: str) -> str:
    return re.sub(r"(?<=.)[aeiou]", "", sound)


_KNOWN = [(english, tuple(sound_of(part) for part in _WORD.findall(phrase.lower()) if part not in _LITTLE), phrase.endswith("*")) for english, words in _WORDS.items() for phrase in words.split(", ")]


def _same(said: str, known: str, any_ending: bool) -> bool:
    """Long words may differ in their vowels, short ones not: too many would then be one."""
    if any_ending:
        return said.startswith(known.rstrip("aeiou"))
    return said == known or len(_bones(known)) > 3 and _bones(said) == _bones(known)


def in_rule_words(question: str) -> str:
    """The English words of a rule for all everyday words in the question that are known here, in the order of the question."""
    said = [sound_of(word) for word in _WORD.findall(question.lower()) if word not in _LITTLE]
    found: dict[str, int] = {}
    for english, parts, any_ending in _KNOWN:
        for at in range(len(said) - len(parts) + 1):
            if all(_same(said[at + n], sound, any_ending and n == len(parts) - 1) for n, sound in enumerate(parts)):
                found[english] = min(at, found.get(english, at))
                break
    return " ".join(dict.fromkeys(word for english in sorted(found, key=found.__getitem__) for word in english.split()))

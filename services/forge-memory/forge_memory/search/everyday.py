"""Everyday Hindi, in Hindi or English letters, in the English words of a building rule. Only a help for the quick first search: no answer is made from it."""

from __future__ import annotations

import re

# the words of a rule: the everyday words for it, in Hindi letters and in English letters
_WORDS: tuple[tuple[str, str, str], ...] = (
    ("setback open space", r"सेटबैक|खुल[ाीे] (?:जगह|स्थान)|खाली जगह|(?:जगह|कितना|कितनी) (?:\S+ )?छोड़\S*", r"set ?back|khul[aie] (?:jagah|jaga)|khali (?:jagah|jaga)|(?:jagah|jaga|kitn[ai])(?: \w+)? ch(?:h)?od\w*|gap"),
    ("front", r"सामने|आगे|अग्र", r"samne|saamne|aage|age ki|front"),
    ("rear", r"पीछे|पिछ\S*|पश्च", r"p(?:ee|i)ch(?:h)?[ea]|pichla|pichli|back side|rear"),
    ("side", r"बगल|साइड|पार्श्व|किनारे", r"bagal|side|kinare"),
    ("height", r"ऊँचाई|ऊंचाई|ऊँचा|ऊंचा|ऊँची|ऊंची|ऊँचे|ऊंचे", r"(?:u|oo)nch\w*|uch+ai|height"),
    ("width", r"चौड़\S*|चौड\S*", r"ch(?:au|ou|o)d\w*|wide|width"),
    ("length", r"लंब\S*|लम्ब\S*", r"lamb\w*|length"),
    ("floor area ratio FAR", r"एफ\.?ए\.?आर|एफ\.?एस\.?आई|तल क्षेत्र", r"far|fsi|f\.a\.r"),
    ("built-up area", r"निर्मित क्षेत्र", r"built ?up"),
    ("ground coverage", r"भू[- ]?आच्छादन|कवरेज|कवर", r"coverage|cover(?:ed)?"),
    ("parking", r"पार्किंग|गाड़\S*|गाडी|कार\b|कारों|वाहन", r"parking|g(?:a|aa)di\w*|gaad\w*|car|cars|bike|scooter"),
    ("basement", r"तहखान\S*|बेसमेंट|तलघर", r"tehkhan\w*|tahkhan\w*|basement|talghar"),
    ("staircase", r"सीढ़\S*|सीढ\S*|ज़ीन\S*|जीन[ाे]", r"s(?:ee|i)d(?:h)?i\w*|zeen\w*|jeen[ae]|stair\w*"),
    ("ramp slope", r"रैंप|रैम्प|ढलान", r"ramp|dhalan|slope"),
    ("lift", r"लिफ्ट", r"lift"),
    ("fire safety", r"आग|अग्नि\S*|फायर|दमकल", r"aag|agni\w*|fire"),
    ("fire no objection certificate", r"एनओसी|अनापत्ति", r"noc"),
    ("balcony projection", r"बालकनी|छज्ज\S*|बालकोनी", r"balcon\w*|ch(?:h)?aj+[ae]\w*"),
    ("parapet railing", r"मुंडेर|रेलिंग|पैरापेट", r"munder|railing|parapet"),
    ("boundary wall compound wall", r"चारदीवारी|चहारदीवारी|बाउंड्री|बाउण्ड्री", r"ch(?:a|aa)rd(?:ee|i)wari|boundary|compound"),
    ("courtyard", r"आँगन|आंगन", r"(?:a|aa)ngan"),
    ("ventilation window", r"हवा|खिड़क\S*|खिडक\S*|रोशनी|वेंटिल\S*|रोशनदान", r"hawa|khidk\w*|roshni|ventilat\w*|window|roshandaan"),
    ("water closet toilet", r"शौचालय|टॉयलेट|बाथरूम|स्नान\S*", r"toilet|bathroom|latrine|shauchalay"),
    ("kitchen", r"रसोई|किचन", r"rasoi|kitchen"),
    ("habitable room", r"कमर\S*|कक्ष", r"kamr\w*|room|rooms"),
    ("storey floor", r"मंज़?िल\S*|तल\b|फ्लोर|माले", r"manzil\w*|manjil\w*|floor|maal[ae]|storey"),
    ("plinth", r"कुर्सी|प्लिंथ", r"kursi|plinth"),
    ("roof terrace", r"छत", r"ch(?:h)?at"),
    ("plot", r"प्लॉट|प्लाट|भूखंड|भूखण्ड|ज़मीन|जमीन", r"plot|z?j?ameen|zamin|jamin"),
    ("road width street", r"सड़क|सडक|रोड|गली|रास्ता", r"sad(?:a)?k|road|gali|rasta"),
    ("building permit", r"नक्श\S*|परमिट|इजाज़?त|अनुमति|मंज़?ूरी|परमिशन|अनुज्ञा", r"naksh\w*|naqsh\w*|permit|permission|ijaz?j?at|manz?j?uri|anumati"),
    ("validity period", r"वैध\S*|वैलिड\S*|कब तक|कितने (?:दिन|साल|महीने)", r"valid\w*|kab tak|kitne (?:din|saal|sal|mahine)"),
    ("fee charges", r"फीस|फ़ीस|शुल्क|कितना पैसा|कितने पैसे|चार्ज", r"fees?|shulk|kitn[ae] paisa|charge\w*"),
    ("penalty unauthorised construction", r"जुर्मान\S*|दंड|दण्ड|पेनल्टी|अवैध|बिना (?:नक्श|अनुमति|इजाज)\S*", r"jurman\w*|penalty|dand|avaidh|bina (?:naksh\w*|permission|ijaj?z?at)"),
    ("completion occupancy certificate", r"पूर्णता|कम्प्लीशन|अधिभोग|ऑक्यूपेंसी", r"completion|occupancy|purnata"),
    ("architect engineer", r"आर्किटेक्ट|वास्तुविद|इंजीनियर|अभियंता", r"architect|engineer"),
    ("rain water harvesting", r"वर्षा जल|बारिश|रेन ?वाटर|रेनवॉटर", r"rain ?water|baarish|barish"),
    ("trees plantation", r"पेड़\S*|पेड\S*|वृक्ष\S*|हरियाली", r"ped\b|pedh?|vriksh|green"),
    ("solar", r"सौर|सोलर", r"solar"),
    ("shop commercial", r"दुकान\S*|व्यावसायिक|वाणिज्यिक|मॉल|बाज़?ार", r"duk(?:a|aa)n\w*|shop\w*|mall|commercial"),
    ("school educational", r"स्कूल|विद्यालय|कॉलेज|कालेज|शैक्षणिक", r"school|college"),
    ("hospital", r"अस्पताल|हॉस्पिटल|नर्सिंग होम", r"aspatal|hospital|nursing home"),
    ("hotel", r"होटल|धर्मशाला|गेस्ट ?हाउस", r"hotel|guest ?house"),
    ("industrial factory", r"कारखान\S*|फैक्ट्री|उद्योग|औद्योगिक", r"karkhan\w*|factory|udyog"),
    ("residential dwelling", r"मकान|घर\b|आवासीय|रिहायशी|फ्लैट|अपार्टमेंट", r"makaan|makan|ghar|flat|flats|apartment|residential"),
    ("women employees feeding room", r"महिला\S*|दूध पिला\S*", r"mahila|doodh"),
    ("accessible disabled persons", r"विकलांग|दिव्यांग|व्हीलचेयर", r"viklang|divyang|wheel ?chair|disabled"),
    ("well borewell water supply", r"कुआँ|कुआं|बोरवेल|पानी", r"kuan|borewell|pani|paani"),
    ("septic tank sewage", r"सेप्टिक|सीवर|नाली", r"septic|sewer|nali|naali"),
    ("minimum", r"कम से कम|न्यूनतम", r"kam se kam|minimum|min"),
    ("maximum", r"ज़्यादा से ज़्यादा|ज्यादा से ज्यादा|अधिकतम", r"(?:z?j?yada|jada) se (?:z?j?yada|jada)|maximum|max"),
    ("extension addition existing building", r"पुरान\S*|बढ़ाना|मरम्मत", r"puran\w*|extension|marammat|repair"),
    ("subdivision of plot layout", r"बँटवारा|बंटवारा|कॉलोनी|ले-?आउट", r"batwara|colony|layout"),
    ("height of room ceiling", r"छत की ऊँचाई|छत की ऊंचाई|कमरे की ऊँचाई|कमरे की ऊंचाई", r"ch(?:h)?at ki (?:u|oo)nch\w*|kamre ki (?:u|oo)nch\w*|ceiling"),
)
_HINDI = re.compile(r"[\u0900-\u097f]")
_KNOWN = [(english, re.compile(rf"(?<![\u0900-\u097f])(?:{hindi})"), re.compile(rf"\b(?:{roman})\b", re.I)) for english, hindi, roman in _WORDS]


def in_rule_words(question: str) -> str:
    """The English words of a rule for all everyday words in the question that are known here."""
    hindi = bool(_HINDI.search(question))
    found = [english for english, letters, roman in _KNOWN if (hindi and letters.search(question)) or roman.search(question)]
    return " ".join(dict.fromkeys(word for words in found for word in words.split()))


def figures_of(question: str) -> str:
    return " ".join(re.findall(r"\d+(?:\.\d+)?", question))

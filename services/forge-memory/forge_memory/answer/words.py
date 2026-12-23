"""Fixed sentences, so the important ones are never left to a model. English, Hindi, and Hindi in English letters."""

from __future__ import annotations

SAID = {
    "note": {
        "en": "The papers were sorted by AI, not checked by a person. Open the page before you rely on a figure.",
        "hi": "काग़ज़ों की छँटाई AI ने की है, किसी व्यक्ति ने जाँच नहीं की। किसी आँकड़े पर भरोसा करने से पहले पन्ना खोलकर देखें।",
        "hinglish": "Papers ki chhantai AI ne ki hai, kisi insaan ne jaanch nahi ki. Figure par bharosa karne se pehle page khol kar dekhein.",
    },
    "not_found": {
        "en": "I did not find this in the papers we hold for {place}.",
        "hi": "{place} के जो काग़ज़ हमारे पास हैं, उनमें यह नहीं मिला।",
        "hinglish": "{place} ke jo papers hamare paas hain, unme yeh nahi mila.",
    },
    "ask": {
        "en": "It depends on: {detail}. Which one is it?",
        "hi": "यह इस पर निर्भर है: {detail}। आपके मामले में क्या है?",
        "hinglish": "Yeh is par depend karta hai: {detail}. Aapke case me kya hai?",
    },
    "no_model": {
        "en": "The answer writer is not available right now. These are the closest passages.",
        "hi": "उत्तर लिखने वाला अभी उपलब्ध नहीं है। ये सबसे नज़दीकी अंश हैं।",
        "hinglish": "Answer likhne wala abhi available nahi hai. Yeh sabse nazdeeki passages hain.",
    },
    "changed_by": {
        "en": "A later paper changes this clause: {paper}, page {page}.",
        "hi": "बाद का एक काग़ज़ इस नियम को बदलता है: {paper}, पन्ना {page}।",
        "hinglish": "Baad ka ek paper is niyam ko badalta hai: {paper}, page {page}.",
    },
    "unclear": {
        "en": "A figure on page {page} is hard to read in the scan. Check it on the page picture.",
        "hi": "पन्ना {page} का एक आँकड़ा स्कैन में साफ़ नहीं है। पन्ने की तस्वीर पर जाँचें।",
        "hinglish": "Page {page} ka ek figure scan me saaf nahi hai. Page ki photo par check karein.",
    },
    "draft": {
        "en": "There is also a draft that is not in use here: {paper}.",
        "hi": "एक मसौदा भी है, जिसका यहाँ उपयोग नहीं हुआ: {paper}।",
        "hinglish": "Ek draft bhi hai, jo yahan use nahi hua: {paper}.",
    },
    "other_place": {
        "en": "We hold no rules of its own for {name}. This is from the papers for {place}; check that they count there.",
        "hi": "{name} के अपने नियम हमारे पास नहीं हैं। यह {place} के काग़ज़ों से है; जाँचें कि वे वहाँ लागू हैं।",
        "hinglish": "{name} ke apne rules hamare paas nahi hain. Yeh {place} ke papers se hai; check karein ki woh wahan lagu hain.",
    },
    "only_in": {
        "en": "The rule on page {page} counts only in {name}.",
        "hi": "पन्ना {page} का नियम केवल {name} में लागू है।",
        "hinglish": "Page {page} ka niyam sirf {name} me lagu hai.",
    },
}


def say(what: str, language: str, **names: object) -> str:
    texts = SAID[what]
    return texts.get(language, texts["en"]).format(**names)

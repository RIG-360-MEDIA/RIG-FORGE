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
    "not_found_both": {
        "en": "I did not find this in the papers we hold for {place}, nor in your office files.",
        "hi": "{place} के जो काग़ज़ हमारे पास हैं, उनमें और आपके ऑफ़िस की फ़ाइलों में यह नहीं मिला।",
        "hinglish": "{place} ke jo papers hamare paas hain, unme aur aapke office ki files me yeh nahi mila.",
    },
    "not_found_office": {
        "en": "I did not find this in your office files.",
        "hi": "आपके ऑफ़िस की फ़ाइलों में यह नहीं मिला।",
        "hinglish": "Aapke office ki files me yeh nahi mila.",
    },
    "note_office": {
        "en": "Read by AI from your files. Open the page before you rely on a figure.",
        "hi": "यह AI ने आपकी फ़ाइलों से पढ़ा है। किसी आँकड़े पर भरोसा करने से पहले पन्ना खोलकर देखें।",
        "hinglish": "Yeh AI ne aapki files se padha hai. Figure par bharosa karne se pehle page khol kar dekhein.",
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
    "moved": {
        "en": "These are the rules for {name} in {state}.",
        "hi": "ये {state} के {name} के नियम हैं।",
        "hinglish": "Yeh {state} ke {name} ke rules hain.",
    },
    "which_place": {
        "en": "Rules differ from place to place. Which city and state is this for?",
        "hi": "नियम हर जगह अलग होते हैं। यह किस शहर और राज्य के लिए है?",
        "hinglish": "Rules har jagah alag hote hain. Yeh kis sheher aur state ke liye hai?",
    },
    "from_law": {"en": "From the official papers:", "hi": "सरकारी काग़ज़ों से:", "hinglish": "Sarkari papers se:"},
    "from_office": {"en": "From your office files:", "hi": "आपके ऑफ़िस की फ़ाइलों से:", "hinglish": "Aapke office ki files se:"},
    "from_project": {"en": "From the project:", "hi": "प्रोजेक्ट से:", "hinglish": "Project se:"},
    "only_office": {
        "en": "This comes from an office file. It shows what was done or written, it is not the rule itself.",
        "hi": "यह ऑफ़िस की फ़ाइल से है। इससे पता चलता है कि क्या किया या लिखा गया, यह ख़ुद नियम नहीं है।",
        "hinglish": "Yeh office ki file se hai. Isse pata chalta hai ki kya kiya ya likha gaya, yeh khud rule nahi hai.",
    },
    "older_copy": {
        "en": "There is a newer copy of this file: {paper}. This is from the older one.",
        "hi": "इस फ़ाइल की नई प्रति मौजूद है: {paper}। यह पुरानी प्रति से है।",
        "hinglish": "Is file ki nayi copy maujood hai: {paper}. Yeh purani copy se hai.",
    },
    "office_draft": {
        "en": "This office file is marked as a draft: {paper}.",
        "hi": "ऑफ़िस की यह फ़ाइल मसौदा है: {paper}।",
        "hinglish": "Office ki yeh file draft hai: {paper}.",
    },
    "office_away": {
        "en": "Your office files could not be searched just now.",
        "hi": "अभी आपके ऑफ़िस की फ़ाइलों में खोज नहीं हो सकी।",
        "hinglish": "Abhi aapke office ki files me search nahi ho saka.",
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

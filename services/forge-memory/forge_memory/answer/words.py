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
    "pictures_found": {
        "en": "These pictures of your office look most like what you asked for.",
        "hi": "आपके ऑफ़िस की ये तस्वीरें आपके सवाल से सबसे ज़्यादा मिलती हैं।",
        "hinglish": "Aapke office ki yeh pictures aapke sawaal se sabse zyada milti hain.",
    },
    "pictures_too": {
        "en": "I found no written paper that answers this. These pictures of your office look most like it.",
        "hi": "इसका जवाब देने वाला कोई लिखा हुआ काग़ज़ नहीं मिला। आपके ऑफ़िस की ये तस्वीरें इससे सबसे ज़्यादा मिलती हैं।",
        "hinglish": "Iska jawab dene wala koi likha hua paper nahi mila. Aapke office ki yeh pictures isse sabse zyada milti hain.",
    },
    "pictures_none": {
        "en": "I found no picture in your office files that fits.",
        "hi": "आपके ऑफ़िस की फ़ाइलों में इससे मिलती कोई तस्वीर नहीं मिली।",
        "hinglish": "Aapke office ki files me isse milti koi picture nahi mili.",
    },
    "pictures_note": {
        "en": "Picked by AI from how the pictures look and what their folders are called. Nobody has checked them.",
        "hi": "AI ने तस्वीरों के रूप और फ़ोल्डर के नाम से चुनी हैं। किसी व्यक्ति ने जाँची नहीं हैं।",
        "hinglish": "AI ne pictures ke look aur folder ke naam se chuni hain. Kisi vyakti ne check nahi ki hain.",
    },
    "files_found": {
        "en": "These files of your office fit best.",
        "hi": "आपके ऑफ़िस की ये फ़ाइलें सबसे ज़्यादा मेल खाती हैं।",
        "hinglish": "Aapke office ki yeh files sabse zyada match karti hain.",
    },
    "files_none": {
        "en": "I found no such file in your office files.",
        "hi": "आपके ऑफ़िस की फ़ाइलों में ऐसी कोई फ़ाइल नहीं मिली।",
        "hinglish": "Aapke office ki files me aisi koi file nahi mili.",
    },
    "files_note": {
        "en": "Found by the file's name, its folder, the words in it and its small preview. Sizes in a drawing were not measured. Nobody has checked this.",
        "hi": "फ़ाइल के नाम, फ़ोल्डर, अंदर के शब्दों और छोटी झलक से चुनी गई हैं। नक्शे के माप नहीं लिए गए। किसी व्यक्ति ने जाँचा नहीं है।",
        "hinglish": "File ke naam, folder, andar ke words aur chhoti preview se chuni hain. Drawing ke size nahi naape gaye. Kisi vyakti ne check nahi kiya hai.",
    },
    "note_office": {
        "en": "Read by AI from your files. Open the page before you rely on a figure.",
        "hi": "यह AI ने आपकी फ़ाइलों से पढ़ा है। किसी आँकड़े पर भरोसा करने से पहले पन्ना खोलकर देखें।",
        "hinglish": "Yeh AI ne aapki files se padha hai. Figure par bharosa karne se pehle page khol kar dekhein.",
    },
    "beside": {
        "en": "This belongs to the rule:",
        "hi": "इस नियम के साथ यह भी है:",
        "hinglish": "Is niyam ke saath yeh bhi hai:",
    },
    "page_short": {"en": "page {page}", "hi": "पन्ना {page}", "hinglish": "page {page}"},
    "points_nowhere": {
        "en": "The rule on page {page} points to {said}, which I could not find in our papers.",
        "hi": "पन्ना {page} का नियम {said} की ओर इशारा करता है, जो हमारे काग़ज़ों में नहीं मिला।",
        "hinglish": "Page {page} ka niyam {said} ka zikr karta hai, jo hamare papers me nahi mila.",
    },
    "points_to_several": {
        "en": "The rule on page {page} points to {said}. That number stands more than once in the paper (pages {pages}): please look which one is meant.",
        "hi": "पन्ना {page} का नियम {said} की ओर इशारा करता है। यह नंबर काग़ज़ में एक से ज़्यादा बार है (पन्ने {pages}): कृपया देखें कौन-सा मतलब है।",
        "hinglish": "Page {page} ka niyam {said} ka zikr karta hai. Yeh number paper me ek se zyada baar hai (pages {pages}): please dekh lein kaunsa matlab hai.",
    },
    "only_if": {
        "en": "Only if this is your case, {words}: ",
        "hi": "केवल तभी, जब आपका मामला यह हो, {words}: ",
        "hinglish": "Sirf tab, jab aapka case yeh ho, {words}: ",
    },
    "special_case": {
        "en": "What I found counts only for {words}. Is that your case? I did not find the general rule.",
        "hi": "जो मिला वह केवल इसके लिए है: {words}। क्या आपका मामला यही है? सामान्य नियम नहीं मिला।",
        "hinglish": "Jo mila woh sirf iske liye hai: {words}. Kya aapka case yahi hai? General niyam nahi mila.",
    },
    "other_case": {
        "en": "Careful: the rules I found are made for another case than yours. I did not find one for your case.",
        "hi": "ध्यान दें: जो नियम मिले वे आपके मामले के नहीं, किसी और मामले के हैं। आपके मामले का नियम नहीं मिला।",
        "hinglish": "Dhyan dein: jo niyam mile woh aapke case ke nahi, kisi aur case ke hain. Aapke case ka niyam nahi mila.",
    },
    "not_looked_twice": {
        "en": "This answer was not double-checked, because the checking step did not work or took too long. Read the page before you use it.",
        "hi": "इस जवाब की दूसरी जाँच नहीं हो पाई (जाँच रुक गई या बहुत देर लगी)। इस्तेमाल से पहले पन्ना ज़रूर पढ़ें।",
        "hinglish": "Is jawab ki doosri jaanch nahi ho payi (jaanch ruk gayi ya bahut der lagi). Use karne se pehle page zaroor padhein.",
    },
    "ask": {
        "en": "It depends on: {detail}. Which one is it?",
        "hi": "यह इस पर निर्भर है: {detail}। आपके मामले में क्या है?",
        "hinglish": "Yeh is par depend karta hai: {detail}. Aapke case me kya hai?",
    },
    "need_plot_size": {
        "en": "To answer this I need one detail from you: the size of the plot.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: प्लॉट का आकार।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: plot ka size.",
    },
    "need_road_width": {
        "en": "To answer this I need one detail from you: the width of the road in front.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: सामने की सड़क की चौड़ाई।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: saamne ki sadak ki chaudai.",
    },
    "need_height": {
        "en": "To answer this I need one detail from you: the height of the building.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: इमारत की ऊँचाई।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: building ki height.",
    },
    "need_use": {
        "en": "To answer this I need one detail from you: what the building is used for.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: इमारत किस काम के लिए है।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: building kis kaam ke liye hai.",
    },
    "need_floors": {
        "en": "To answer this I need one detail from you: the number of floors.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: मंज़िलों की संख्या।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: kitni manzil hai.",
    },
    "need_place": {
        "en": "To answer this I need one detail from you: the town and the state.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: शहर और राज्य।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: sheher aur state.",
    },
    "need_day": {
        "en": "To answer this I need one detail from you: the day of the approval or application.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: मंज़ूरी या आवेदन की तारीख़।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: approval ya application ki date.",
    },
    "need_new_or_old": {
        "en": "To answer this I need one detail from you: whether this is a new building or a change to an old one.",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: यह नई इमारत है या पुरानी में बदलाव।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: yeh nayi building hai ya purani me badlav.",
    },
    "need_zone": {
        "en": "To answer this I need one detail from you: the zone of the plot in the master plan (residential, commercial, ...).",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: मास्टर प्लान में प्लॉट का ज़ोन (आवासीय, व्यावसायिक, ...)।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: master plan me plot ka zone (residential, commercial, ...).",
    },
    "ready_program": {
        "en": "The first figure comes from the list of ready figures. A program held it against its page, no person has checked it.",
        "hi": "पहला आँकड़ा तैयार आँकड़ों की सूची से है। एक प्रोग्राम ने उसे पन्ने से मिलाया है, किसी व्यक्ति ने जाँच नहीं की।",
        "hinglish": "Pehla figure taiyaar figures ki list se hai. Ek program ne use page se milaya hai, kisi insaan ne jaanch nahi ki.",
    },
    "ready_person": {
        "en": "The first figure comes from the list of ready figures. Two people checked it against its page.",
        "hi": "पहला आँकड़ा तैयार आँकड़ों की सूची से है। दो लोगों ने उसे पन्ने से मिलाकर जाँचा है।",
        "hinglish": "Pehla figure taiyaar figures ki list se hai. Do logon ne use page se mila kar jaancha hai.",
    },
    "ready_doubt": {
        "en": "A figure is ready for this, but it was not used: a more special rule may apply, and that one is not read for certain. Please look there yourself: {where}.",
        "hi": "इसके लिए एक तैयार आँकड़ा है, पर उसे इस्तेमाल नहीं किया गया: कोई ज़्यादा ख़ास नियम लागू हो सकता है, और वह पक्के तौर पर पढ़ा नहीं गया है। कृपया ख़ुद वहाँ देखें: {where}।",
        "hinglish": "Iske liye ek taiyaar figure hai, par use nahi kiya gaya: koi zyada khaas niyam laagu ho sakta hai, aur woh pakka padha nahi gaya hai. Kripya khud wahan dekhein: {where}.",
    },
    "ready_doubt_place": {"en": "{paper}, page {page}", "hi": "{paper}, पन्ना {page}", "hinglish": "{paper}, page {page}"},
    "ready_doubt_closed": {"en": "a paper that you may not open", "hi": "एक काग़ज़ जिसे आप नहीं खोल सकते", "hinglish": "ek paper jise aap nahi khol sakte"},
    "need_measures": {
        "en": "To answer this I need one detail from you: the measures of your design (plot, open spaces, floors, height).",
        "hi": "इसका उत्तर देने के लिए आपसे एक बात जाननी है: आपके डिज़ाइन के माप (प्लॉट, खुली जगह, मंज़िलें, ऊँचाई)।",
        "hinglish": "Iska jawab dene ke liye aapse ek baat jaanni hai: aapke design ke measures (plot, open space, floors, height).",
    },
    "land_taken": {
        "en": "I took {said} as {size} sq m, the usual size in {state}. If your deed says otherwise, tell me the plot in sq m.",
        "hi": "मैंने {said} को {size} वर्ग मीटर माना है, जो {state} में आम नाप है। काग़ज़ में कुछ और लिखा हो तो प्लॉट वर्ग मीटर में बताएँ।",
        "hinglish": "Maine {said} ko {size} sq m maana hai, jo {state} me aam naap hai. Registry me kuch aur likha ho to plot sq m me batayein.",
    },
    "land_unknown": {
        "en": "{said} is not the same size everywhere, so I did not use it. Tell me the plot in sq m to get the rule for exactly this size.",
        "hi": "{said} हर जगह एक जैसा नहीं होता, इसलिए मैंने इसे नहीं लिया। ठीक इसी आकार का नियम पाने के लिए प्लॉट वर्ग मीटर में बताएँ।",
        "hinglish": "{said} har jagah ek jaisa nahi hota, isliye maine ise nahi liya. Theek isi size ka niyam paane ke liye plot sq m me batayein.",
    },
    "clash": {
        "en": "Two papers do not agree here. {one}, page {first}: “{words}”. {two}, page {second}: “{others}”. Both count as far as we know{newer}. Ask the authority which one it uses.",
        "hi": "यहाँ दो काग़ज़ एक जैसा नहीं कहते। {one}, पन्ना {first}: “{words}”। {two}, पन्ना {second}: “{others}”। जहाँ तक हमें पता है दोनों लागू हैं{newer}। प्राधिकरण से पूछें कि वह किसे मानता है।",
        "hinglish": "Yahan do papers ek jaisa nahi kehte. {one}, page {first}: “{words}”. {two}, page {second}: “{others}”. Jahan tak hume pata hai dono lagu hain{newer}. Authority se poochein ki woh kaunsa maanti hai.",
    },
    "state_newer": {
        "en": "The rules of {state} are newer than the town's own book here, and they give another figure. The newer one stands first: {newer}. The older one: {older}. Ask the authority whether the town's own figure still counts.",
        "hi": "यहाँ {state} के नियम शहर की अपनी किताब से नए हैं और उनका आँकड़ा अलग है। नया पहले लिखा है: {newer}। पुराना: {older}। प्राधिकरण से पूछें कि शहर का अपना आँकड़ा अब भी मान्य है या नहीं।",
        "hinglish": "Yahan {state} ke niyam sheher ki apni kitaab se naye hain aur unka figure alag hai. Naya pehle likha hai: {newer}. Purana: {older}. Authority se poochein ki sheher ka apna figure ab bhi chalta hai ya nahi.",
    },
    "state_general": {
        "en": "This is the general rule of {state}. A town can have its own book with other figures: name the town to get its rule.",
        "hi": "यह {state} का सामान्य नियम है। किसी शहर की अपनी किताब हो सकती है, जिसमें आँकड़े अलग हों: उसका नियम पाने के लिए शहर का नाम लिखें।",
        "hinglish": "Yeh {state} ka general niyam hai. Kisi sheher ki apni kitaab ho sakti hai jisme figures alag hon: uska niyam paane ke liye sheher ka naam likhein.",
    },
    "clash_newer": {"en": "; the newer one is {paper}", "hi": "; नया वाला {paper} है", "hinglish": "; naya wala {paper} hai"},
    "as_of_day": {
        "en": "These are the rules as they counted on {day}, not those of today. Whether an approval from then still holds, only the authority can say.",
        "hi": "ये नियम {day} को लागू थे, आज के नहीं हैं। उस समय की मंज़ूरी अब भी मान्य है या नहीं, यह केवल प्राधिकरण बता सकता है।",
        "hinglish": "Yeh niyam {day} ko lagu the, aaj ke nahi hain. Us samay ki manzoori ab bhi chalti hai ya nahi, yeh sirf authority bata sakti hai.",
    },
    "day_guessed": {
        "en": "You gave no exact day, so I took {day}. If the rules changed around then, the answer can differ: tell me the day of the approval.",
        "hi": "आपने पूरी तारीख़ नहीं बताई, इसलिए मैंने {day} ली है। अगर उसी समय नियम बदले हों तो जवाब अलग हो सकता है: मंज़ूरी की तारीख़ बताएँ।",
        "hinglish": "Aapne poori tareekh nahi batayi, isliye maine {day} li hai. Agar usi samay niyam badle hon to jawab alag ho sakta hai: manzoori ki tareekh batayein.",
    },
    "day_unclear": {
        "en": "I could not read the day you mean, so these are the rules of today. Write the day like 15 March 2018.",
        "hi": "आपकी बताई तारीख़ समझ नहीं आई, इसलिए ये आज के नियम हैं। तारीख़ ऐसे लिखें: 15 मार्च 2018।",
        "hinglish": "Aapki batayi tareekh samajh nahi aayi, isliye yeh aaj ke niyam hain. Tareekh aise likhein: 15 March 2018.",
    },
    "home_taken": {
        "en": "You named no place, so I looked in {place}, where you work. For another place, name it.",
        "hi": "आपने कोई जगह नहीं बताई, इसलिए मैंने {place} के नियम देखे, जहाँ आप काम करते हैं। दूसरी जगह हो तो उसका नाम लिखें।",
        "hinglish": "Aapne koi jagah nahi batayi, isliye maine {place} ke niyam dekhe, jahan aap kaam karte hain. Doosri jagah ho to uska naam likhein.",
    },
    "held_papers": {
        "en": "For {place} we hold {count} papers that count: {papers}. If the rule stands in another paper, we do not have it.",
        "hi": "{place} के लिए हमारे पास {count} लागू काग़ज़ हैं: {papers}। अगर नियम किसी और काग़ज़ में है तो वह हमारे पास नहीं है।",
        "hinglish": "{place} ke liye hamare paas {count} lagu papers hain: {papers}. Agar niyam kisi aur paper me hai to woh hamare paas nahi hai.",
    },
    "held_none": {
        "en": "For {place} we hold no paper that counts.",
        "hi": "{place} के लिए हमारे पास कोई लागू काग़ज़ नहीं है।",
        "hinglish": "{place} ke liye hamare paas koi lagu paper nahi hai.",
    },
    "held_more": {"en": "and {count} more", "hi": "और {count} और", "hinglish": "aur {count} aur"},
    "town_not_held": {
        "en": "Of {name} itself we hold no paper.",
        "hi": "ख़ुद {name} का कोई काग़ज़ हमारे पास नहीं है।",
        "hinglish": "Khud {name} ka koi paper hamare paas nahi hai.",
    },
    "open_point": {
        "en": "Not settled about these rules: {means}",
        "hi": "इन नियमों के बारे में एक बात अभी तय नहीं है (अंग्रेज़ी में): {means}",
        "hinglish": "In rules ke baare mein ek baat abhi tay nahi hai (English mein): {means}",
    },
    "unsorted": {
        "en": "Also found, but not sorted for sure and not used for the answer: {paper}, page {page}.",
        "hi": "यह भी मिला, पर इसका दर्जा पक्का नहीं है, इसलिए जवाब में नहीं लिया गया: {paper}, पन्ना {page}।",
        "hinglish": "Yeh bhi mila, par iska darja pakka nahi hai, isliye jawab mein nahi liya gaya: {paper}, page {page}.",
    },
    "not_tested": {
        "en": "Answers for {state} have not been tested yet. Read the page yourself before you rely on this.",
        "hi": "{state} के जवाब अभी परखे नहीं गए हैं। इस पर भरोसा करने से पहले पन्ना ख़ुद पढ़ लें।",
        "hinglish": "{state} ke jawab abhi test nahi hue hain. Is par bharosa karne se pehle page khud padh lein.",
    },
    "from_before": {
        "en": "I used from before: {things}. Tell me if this is another building.",
        "hi": "पहले की बात से लिया: {things}। अगर यह दूसरी इमारत है तो बताएँ।",
        "hinglish": "Pehle ki baat se liya: {things}. Agar yeh doosri building hai to batayein.",
    },
    "not_looked_at": {
        "en": "Not looked at yet: {things}.",
        "hi": "अभी नहीं देखा गया: {things}।",
        "hinglish": "Abhi nahi dekha gaya: {things}.",
    },
    "not_all_rules": {
        "en": "Only these limits were checked. Fire, airport, heritage and national code rules may ask for more.",
        "hi": "केवल इन सीमाओं की जाँच हुई है। अग्नि, हवाई अड्डा, धरोहर और राष्ट्रीय कोड के नियम और भी माँग सकते हैं।",
        "hinglish": "Sirf in limits ki jaanch hui hai. Fire, airport, heritage aur national code ke rules aur bhi maang sakte hain.",
    },
    "open": {
        "en": "Not found in the papers I looked through: {things}.",
        "hi": "जो काग़ज़ मैंने देखे, उनमें यह नहीं मिला: {things}।",
        "hinglish": "Jo papers maine dekhe, unme yeh nahi mila: {things}.",
    },
    "from_sum": {"en": "Calculated:", "hi": "हिसाब:", "hinglish": "Hisaab:"},
    "no_model": {
        "en": "The answer writer is not available right now. These are the closest passages.",
        "hi": "उत्तर लिखने वाला अभी उपलब्ध नहीं है। ये सबसे नज़दीकी अंश हैं।",
        "hinglish": "Answer likhne wala abhi available nahi hai. Yeh sabse nazdeeki passages hain.",
    },
    "which_town": {
        "en": "What I found counts only in {names}. For which town is your question?",
        "hi": "जो मिला, वह केवल {names} में लागू है। आपका सवाल किस शहर के लिए है?",
        "hinglish": "Jo mila, woh sirf {names} me lagu hai. Aapka sawaal kis sheher ke liye hai?",
    },
    "broken": {
        "en": "Something was not working while I looked this up, so I can not say what the papers hold. Please ask again in a few minutes.",
        "hi": "खोजते समय कुछ काम नहीं कर रहा था, इसलिए मैं नहीं कह सकता कि काग़ज़ों में क्या है। कृपया कुछ मिनट बाद फिर पूछें।",
        "hinglish": "Dhoondhte waqt kuch kaam nahi kar raha tha, isliye main nahi bata sakta ki papers me kya hai. Kuch minute baad phir poochhein.",
    },
    "part_down": {
        "en": "One look-up did not work. What is missing here may still be in the papers: please ask for it again.",
        "hi": "एक खोज काम नहीं कर पाई। जो यहाँ नहीं है, वह काग़ज़ों में हो सकता है: कृपया उसे फिर पूछें।",
        "hinglish": "Ek khoj kaam nahi kar payi. Jo yahan nahi hai, woh papers me ho sakta hai: use phir se poochhein.",
    },
    "page_of": {"en": "{paper}, page {pages}", "hi": "{paper}, पन्ना {pages}", "hinglish": "{paper}, page {pages}"},
    "changed_by": {
        "en": "Later papers change this clause: {papers}.",
        "hi": "बाद के काग़ज़ इस नियम को बदलते हैं: {papers}।",
        "hinglish": "Baad ke papers is niyam ko badalte hain: {papers}.",
    },
    "struck": {
        "en": "{named}, where the older text gave this, was taken out by a later paper ({day}). The old figure no longer counts, and I found no new one in its place.",
        "hi": "पुराने पाठ में यह {named} में था, जिसे बाद के काग़ज़ ({day}) ने हटा दिया है। पुराना आँकड़ा अब लागू नहीं है, और उसकी जगह नया मुझे नहीं मिला।",
        "hinglish": "Purane text me yeh {named} me tha, jise baad ke paper ({day}) ne hata diya hai. Purana figure ab lagu nahi hai, aur uski jagah naya mujhe nahi mila.",
    },
    "maybe_changed": {
        "en": "The rule on page {page} was also changed by {paper} (see its page {at}), the place is not certain. Read that page before you use this.",
        "hi": "पन्ना {page} के नियम को {paper} (उसका पन्ना {at} देखें) ने भी बदला है, पर ठीक किस जगह, यह पक्का नहीं है। इस्तेमाल से पहले वह पन्ना पढ़ लें।",
        "hinglish": "Page {page} ke niyam ko {paper} (uska page {at} dekhein) ne bhi badla hai, par theek kis jagah, yeh pakka nahi hai. Istemal se pehle woh page padh lein.",
    },
    "maybe_new": {
        "en": "This comes from a later paper, {paper}, page {page}. It seems to change the rule on page {at} of {old}, but which rule it changes is not certain. Compare both pages before you use it.",
        "hi": "यह बाद के काग़ज़ {paper}, पन्ना {page} से है। लगता है कि यह {old} के पन्ना {at} के नियम को बदलता है, पर ठीक किस नियम को, यह पक्का नहीं है। इस्तेमाल से पहले दोनों पन्ने मिला लें।",
        "hinglish": "Yeh baad ke paper {paper}, page {page} se hai. Lagta hai ki yeh {old} ke page {at} ke niyam ko badalta hai, par theek kis niyam ko, yeh pakka nahi hai. Istemal se pehle dono page mila lein.",
    },
    "unplaced": {
        "en": "Later papers also change {paper}, and I could not find out which clause they mean: {papers}. Look there before you use this rule.",
        "hi": "बाद के काग़ज़ भी {paper} को बदलते हैं, पर किस नियम को, यह मुझे पता नहीं चला: {papers}। इस नियम का इस्तेमाल करने से पहले वहाँ देख लें।",
        "hinglish": "Baad ke papers bhi {paper} ko badalte hain, par kis niyam ko, yeh mujhe pata nahi chala: {papers}. Is niyam ka istemal karne se pehle wahan dekh lein.",
    },
    "unplaced_more": {
        "en": "; and {count} more",
        "hi": "; और {count} और",
        "hinglish": "; aur {count} aur",
    },
    "unseen_change": {
        "en": "Careful: a later paper changes the rule on page {page}, and I can not show it here (it may be for office use only, or not count in this place). This may be the old rule. Check it before you use it.",
        "hi": "सावधान: बाद का एक काग़ज़ पन्ना {page} के नियम को बदलता है, और वह काग़ज़ मैं यहाँ नहीं दिखा सकता (हो सकता है वह सिर्फ़ दफ़्तर के लिए हो, या इस जगह लागू न हो)। यह पुराना नियम हो सकता है। इस्तेमाल से पहले जाँच लें।",
        "hinglish": "Savdhan: baad ka ek paper page {page} ke niyam ko badalta hai, aur woh paper main yahan nahi dikha sakta (ho sakta hai woh sirf "
                    "office ke liye ho, ya is jagah lagu na ho). Yeh purana niyam ho sakta hai. Istemal se pehle jaanch lein.",
    },
    "changed_seen": {
        "en": "Later papers change this clause too, but as far as I can see not this point: {papers}.",
        "hi": "बाद के काग़ज़ भी इस नियम को बदलते हैं, पर जहाँ तक मैं देख सका, इस बात को नहीं: {papers}।",
        "hinglish": "Baad ke papers bhi is niyam ko badalte hain, par jahan tak dikha is baat ko nahi: {papers}.",
    },
    "maybe_newer": {
        "en": "Careful: we hold another paper of this law that is not sorted for sure. It may be newer than {paper}.",
        "hi": "ध्यान दें: इस क़ानून का एक और काग़ज़ हमारे पास है जिसकी छँटाई पक्की नहीं है। वह {paper} से नया हो सकता है।",
        "hinglish": "Dhyan dein: is kanoon ka ek aur paper hamare paas hai jiski chhantai pakki nahi hai. Woh {paper} se naya ho sakta hai.",
    },
    "warned": {
        "en": "Known about {paper}: {words}",
        "hi": "{paper} के बारे में ध्यान रखें: {words}",
        "hinglish": "{paper} ke baare me dhyan rakhein: {words}",
    },
    "table_not_sure": {
        "en": "This stands in the table on page {page} of {paper}. The table could not be read for certain, so no figure is given from it: please read it on the page itself.",
        "hi": "यह {paper} के पन्ना {page} की तालिका में है। तालिका पक्के तौर पर पढ़ी नहीं जा सकी, इसलिए उससे कोई आँकड़ा नहीं दिया गया: कृपया पन्ने पर ख़ुद देखें।",
        "hinglish": "Yeh {paper} ke page {page} ki table mein hai. Table pakke taur par padhi nahi ja saki, isliye us se koi figure nahi diya gaya: kripya page par khud dekhein.",
    },
    "overtaken": {
        "en": "A later paper has new words for this: {paper}, page {page}. Its figure could not be read for certain, so no figure is given here. Please read that page.",
        "hi": "इस पर एक बाद का काग़ज़ नई बात कहता है: {paper}, पन्ना {page}। उसका आँकड़ा पक्के तौर पर पढ़ा नहीं जा सका, इसलिए यहाँ कोई आँकड़ा नहीं दिया गया। कृपया वह पन्ना पढ़ें।",
        "hinglish": "Is par ek baad ka paper nayi baat kehta hai: {paper}, page {page}. Uska figure pakke taur par padha nahi ja saka, isliye yahan koi figure nahi diya gaya. Kripya woh page padhein.",
    },
    "hangs_on": {
        "en": "This can hang on something you did not say: {fact}.",
        "hi": "यह उस बात पर निर्भर हो सकता है जो आपने नहीं बताई: {fact}।",
        "hinglish": "Yeh us baat par nirbhar ho sakta hai jo aapne nahi batayi: {fact}.",
    },
    "table_maybe": {
        "en": "It may stand in the table on page {page} of {paper}. That table could not be read for certain: please look at the page itself.",
        "hi": "यह {paper} के पन्ना {page} की तालिका में हो सकता है। वह तालिका पक्के तौर पर पढ़ी नहीं जा सकी: कृपया पन्ना ख़ुद देखें।",
        "hinglish": "Yeh {paper} ke page {page} ki table mein ho sakta hai. Woh table pakke taur par padhi nahi ja saki: kripya page khud dekhein.",
    },
    "text_broken": {
        "en": "This stands on page {page} of {paper}. The stored words of that page are broken, so no figure is given from it: please read it on the page itself.",
        "hi": "यह {paper} के पन्ना {page} पर है। उस पन्ने के सहेजे हुए शब्द ख़राब हैं, इसलिए उससे कोई आँकड़ा नहीं दिया गया: कृपया पन्ने पर ख़ुद देखें।",
        "hinglish": "Yeh {paper} ke page {page} par hai. Us page ke saved shabd kharab hain, isliye us se koi figure nahi diya gaya: kripya page par khud dekhein.",
    },
    "text_broken_maybe": {
        "en": "It may stand on page {page} of {paper}. The stored words of that page are broken: please look at the page itself.",
        "hi": "यह {paper} के पन्ना {page} पर हो सकता है। उस पन्ने के सहेजे हुए शब्द ख़राब हैं: कृपया पन्ना ख़ुद देखें।",
        "hinglish": "Yeh {paper} ke page {page} par ho sakta hai. Us page ke saved shabd kharab hain: kripya page khud dekhein.",
    },
    "table_partly": {
        "en": "Some cells of the table on page {page} of {paper} could not be read for certain and are left out here. Compare with the page shown.",
        "hi": "{paper} के पन्ना {page} की तालिका के कुछ खाने पक्के तौर पर पढ़े नहीं जा सके और यहाँ छोड़ दिए गए हैं। दिखाए गए पन्ने से मिला लें।",
        "hinglish": "{paper} ke page {page} ki table ke kuch khaane pakke taur par padhe nahi ja sake aur yahan chhod diye gaye hain. Dikhaye gaye page se mila lein.",
    },
    "table_unchecked": {
        "en": "The figures of the table on page {page} of {paper} have not been checked against the page yet. Compare them with the page shown.",
        "hi": "{paper} के पन्ना {page} की तालिका के आँकड़े अभी पन्ने से मिलाए नहीं गए हैं। दिखाए गए पन्ने से मिला लें।",
        "hinglish": "{paper} ke page {page} ki table ke figures abhi page se milaye nahi gaye hain. Dikhaye gaye page se mila lein.",
    },
    "unclear": {
        "en": "A figure on page {page} is hard to read in the scan. Check it on the page picture.",
        "hi": "पन्ना {page} का एक आँकड़ा स्कैन में साफ़ नहीं है। पन्ने की तस्वीर पर जाँचें।",
        "hinglish": "Page {page} ka ek figure scan me saaf nahi hai. Page ki photo par check karein.",
    },
    "limit": {
        "en": "Mind the limit in the rule on page {page}: “{words}”.",
        "hi": "पन्ना {page} के नियम की सीमा पर ध्यान दें: “{words}”।",
        "hinglish": "Page {page} ke niyam ki limit par dhyan dein: “{words}”.",
    },
    "special": {
        "en": "The rule on page {page} is made for a special case: {words}. I did not find the general rule.",
        "hi": "पन्ना {page} का नियम एक ख़ास मामले के लिए है: {words}। सामान्य नियम मुझे नहीं मिला।",
        "hinglish": "Page {page} ka niyam ek khaas case ke liye hai: {words}. General niyam mujhe nahi mila.",
    },
    "general_only": {
        "en": "This is the general rule. I found no special rule for {words}; there may be one.",
        "hi": "यह सामान्य नियम है। {words} के लिए अलग नियम मुझे नहीं मिला; हो सकता है कि ऐसा नियम हो।",
        "hinglish": "Yeh general niyam hai. {words} ke liye alag niyam mujhe nahi mila; ho sakta hai aisa niyam ho.",
    },
    "not_covered": {
        "en": "The rules we hold do not count for {name}, so I give no figure from them. {paper}, page {page}, says: “{words}”.",
        "hi": "हमारे पास जो नियम हैं वे {name} पर लागू नहीं होते, इसलिए उनका कोई आँकड़ा नहीं देता। {paper}, पन्ना {page}: “{words}”।",
        "hinglish": "Hamare paas jo niyam hain woh {name} par lagu nahi hote, isliye unka koi figure nahi deta. {paper}, page {page}: “{words}”.",
    },
    "special_too": {
        "en": "The rule on page {page} is made for a special case: {words}.",
        "hi": "पन्ना {page} का नियम एक ख़ास मामले के लिए है: {words}।",
        "hinglish": "Page {page} ka niyam ek khaas case ke liye hai: {words}.",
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
    "took_town": {
        "en": "I took this as {name} in {place}. If you mean another town, tell me its state.",
        "hi": "मैंने इसे {place} का {name} माना है। अगर कोई और शहर है तो उसका राज्य बताएँ।",
        "hinglish": "Maine ise {place} ka {name} maana hai. Koi aur town ho to uska state batayein.",
    },
    "village": {
        "en": "{name} is a village. The papers we hold for {place} are made for towns, so I give none of their figures. If the plot lies in the planning area of a "
              "town, tell me which town.",
        "hi": "{name} एक गाँव है। {place} के जो काग़ज़ हमारे पास हैं वे शहरों के लिए हैं, इसलिए उनका कोई आँकड़ा नहीं देता। अगर प्लॉट किसी शहर के प्लानिंग क्षेत्र में है, तो शहर का नाम बताइए।",
        "hinglish": "{name} ek gaon hai. {place} ke jo papers hamare paas hain woh sheheron ke liye hain, isliye unka koi figure nahi deta. Agar plot kisi "
                    "sheher ke planning area me hai, to sheher ka naam bataiye.",
    },
    "misprint": {
        "en": "Page {page} prints this measure in mm; metres must be meant. Please check the page.",
        "hi": "पन्ना {page} पर यह माप मिमी में छपा है; मतलब मीटर ही होगा। कृपया पन्ना देख लें।",
        "hinglish": "Panna {page} par yeh measure mm me chhapa hai; matlab meter hi hoga. Page dekh lein.",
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


# What a rule asks for, in front of its own words: "road width Up to 18".
CONDITION = {
    "special": {"en": "for", "hi": "किसके लिए", "hinglish": "kiske liye"}, "measure": {"en": "with", "hi": "जब", "hinglish": "jab"},
    "plot": {"en": "plot size", "hi": "प्लॉट का आकार", "hinglish": "plot size"}, "road": {"en": "road width", "hi": "सड़क की चौड़ाई", "hinglish": "road ki chaudai"},
    "height": {"en": "building height", "hi": "इमारत की ऊँचाई", "hinglish": "building ki height"}, "floors": {"en": "floors", "hi": "मंज़िलें", "hinglish": "manzil"},
    "use": {"en": "for", "hi": "किसके लिए", "hinglish": "kiske liye"}, "new_or_old": {"en": "for", "hi": "किसके लिए", "hinglish": "kiske liye"}, "scheme": {"en": "for", "hi": "किसके लिए", "hinglish": "kiske liye"},
}


def condition(kind: str, words: str, language: str) -> str:
    """A condition that the person did not speak of, in few words."""
    names = CONDITION[kind]
    return f"{names.get(language, names['en'])} “{words.removeprefix(kind).strip()}”"


def say(what: str, language: str, **names: object) -> str:
    texts = SAID[what]
    return texts.get(language, texts["en"]).format(**names)


# The few English words that code itself writes behind a calculation.
CALCULATED = {
    "hi": {": yes": ": हाँ", ": no": ": नहीं", " (the assistant's own sum, please check it)": " (यह मेरा अपना हिसाब है, कृपया जाँच लें)",
           " (the limit is from an office file, not from a rule)": " (यह सीमा दफ़्तर की फ़ाइल से है, नियम से नहीं)",
           " (the page does not say in so many words that this is the limit, please check)": " (पन्ने पर साफ़ शब्दों में नहीं लिखा कि यही सीमा है, कृपया जाँच लें)"},
    "hinglish": {": yes": ": haan", ": no": ": nahi", " (the assistant's own sum, please check it)": " (yeh mera apna hisaab hai, please check kar lein)",
                 " (the limit is from an office file, not from a rule)": " (yeh limit office ki file se hai, niyam se nahi)",
                 " (the page does not say in so many words that this is the limit, please check)": " (page par saaf nahi likha ki yahi limit hai, please check kar lein)"},
}


def calculated(line: str, language: str) -> str:
    """A calculation as the reader sees it. The line itself stays as it is: the answer is checked against it."""
    end = ""
    for english, own in CALCULATED.get(language, {}).items():
        if english.startswith(" (") and line.endswith(english):
            line, end = line[:-len(english)], own
    for english, own in CALCULATED.get(language, {}).items():
        if english.startswith(":") and line.endswith(english):
            line = line[:-len(english)] + own
    return line + end

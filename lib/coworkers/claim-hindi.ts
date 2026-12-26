/**
 * The same as claim-words.ts for Hindi, in its own letters and in English ones: "maine mail kar diya", "मेल भेज दिया है",
 * "meeting book ho gayi". Who did it stands before "ne" / "ने"; only "maine" and "humne", or nobody at all, can be the coworker.
 */
import { above, plainHindi, type Sentence } from './claim-text'
import type { About, Hit, Weight } from './claim-words'

const W = String.raw
const L = W`(?<![\p{L}\p{M}\p{N}])`
const R = W`(?![\p{L}\p{M}\p{N}])`
const re = (s: string): RegExp => new RegExp(s, 'giu')

const GAVE = W` ?(?:diya|dia|diye|di|de diya|liya|liye|li|chuka|chuki|chuke|daala|dala|दिया|दी|दिए|दिये|लिया|ली|लिए|चुका|चुकी|चुके|डाला|डाली)`
const WENT = W`(?:gaya|gayi|gayee|gaye|gya|gyi|गया|गई|गयी|गए|गये)`
const IS = W`(?:hai|hain|h|he|tha|thi|the|hu|hoon|hun|है|हैं|था|थी|थे|हूं)`
/** Between the thing and "kar diya": "mail Ravi ko kar diya". */
const TO_WHOM = W`(?:(?: [\p{L}\p{M}.]+){1,3} (?:ko|को)| (?:bhi|abhi|turant|hi|to|already|भी|अभी|तुरंत|ही|तो))?`
/** "… kar diya", "… kiya hai", "… ho gaya". */
const made = (nouns: string): string => W`${L}(?:${nouns})${TO_WHOM} (?:(?:kar|kr|karwa|karva|karwaa|कर|करवा)${GAVE}(?: ${WENT})?|(?:kiya|kiye|ki|kari|किया|किए|किये|की) ${IS}|(?:ho|हो) ?(?:${WENT}|chuka|chuki|chuke|चुका|चुकी|चुके))${R}`
const gave = (stems: string): string => W`${L}(?:${stems})${GAVE}(?: ${WENT})?${R}`
const past = (forms: string): string => W`${L}(?:${forms})(?: ${WENT})?(?= ${IS}${R}|[।.!]?\s*$|,)`

const MAIL = W`e-?mail|mail|message|msg|whats-?app|sms|मेल|ईमेल|ई-मेल|मैसेज|संदेश|व्हाट्सएप|व्हाट्सऐप`
const SEND = W`${MAIL}|forward|fwd|upload|submit|post|publish|reply|inform|notify|invite|send|courier|payment|pay|transfer|फॉरवर्ड|फारवर्ड|अपलोड|सबमिट|पोस्ट|प्रकाशित|रिप्लाई|सूचित|इन्फॉर्म|इनफॉर्म|इनवाइट|आमंत्रित|भुगतान|पेमेंट|ट्रांसफर|सेंड`
const BOOK = W`book|reserve|schedule|re-?schedule|cancel|postpone|tay|radd|बुक|आरक्षित|शेड्यूल|रीशेड्यूल|तय|रद्द|कैंसल|कैंसिल|स्थगित`
const CHANGE = W`update|change|edit|rename|move|assign|close|mark|fix|shift|band|set|add|register|create|darj|approve|अपडेट|चेंज|एडिट|असाइन|बंद|मार्क|फिक्स|दर्ज|ऐड|एड|सेट|रजिस्टर|मूव`
const HARD = W`file|excel|pdf|ppt|sheet|workbook|फाइल|एक्सेल|पीडीएफ|पीपीटी|शीट`
const SOFT = W`report|document|letter|chitt?hi|patra|notice|proposal|word|रिपोर्ट|दस्तावेज|पत्र|चिट्ठी|लेटर|नोटिस|प्रस्ताव|वर्ड`
const PAPER_DONE = W`(?:${gave('bana|likh|बना|लिख')}|${made('taiyar|tayyar|tayar|ready|save|create|generate|download|export|prepare|तैयार|सेव|जनरेट|डाउनलोड')}|${past('banaya|banayi|banai|banaye|likha|likhi|बनाया|बनाई|बनायी|बनाए|लिखा|लिखी')}|${L}(?:ban|बन) ?${WENT}${R})`

/** The last column: only with this in the sentence is it plain what was changed. */
const FORMS: ReadonlyArray<readonly [About, RegExp, Weight, RegExp?]> = [
  ['sent', re(gave('bhej|bhijwa|bhijva|भेज|भिजवा')), 'sure'],
  ['sent', re(past('bheja|bheji|bheje|भेजा|भेजी|भेजे')), 'sure'],
  ['sent', re(made(SEND)), 'sure'],
  ['sent', re(W`${L}(?:jawab|jawaab|uttar|reply|जवाब|उत्तर|रिप्लाई)${TO_WHOM} (?:de|दे)${GAVE}${R}`), 'sure'],
  ['sent', re(made('share|jama|file|remind|call|phone|contact|शेयर|साझा|जमा|दाखिल|कॉल|फोन')), 'likely'],
  ['sent', re(gave('bata|pahuncha|pahucha|बता|पहुंचा')), 'likely'],
  ['sent', re(W`${L}(?:${MAIL}|invite|reminder|letter|report|रिमाइंडर|पत्र|रिपोर्ट)(?: [\p{L}\p{M}]+){0,3} (?:chala|chali|chale|चला|चली|चले) ${WENT}${R}`), 'open'],
  ['deleted', re(gave('hata|mita|uda|हटा|मिटा|उडा')), 'sure', /./],
  ['deleted', re(past('hataya|hatayi|hataye|mitaya|हटाया|हटाई|हटाए|मिटाया|मिटाई|मिटाए')), 'sure', /./],
  ['deleted', re(made('delete|remove|trash|डिलीट|रिमूव')), 'sure', /./],
  ['file', re(W`${L}(?:${HARD})${R}[^।.\n]{0,40}?${PAPER_DONE}`), 'sure'],
  ['file', re(W`${L}(?:${SOFT})${R}[^।.\n]{0,40}?${PAPER_DONE}`), 'likely'],
  ['file', re(made('save|download|सेव|डाउनलोड')), 'likely'],
  ['changed', re(W`${L}(?:task|ticket|project|event|reminder|folder|टास्क|टिकट|प्रोजेक्ट|इवेंट|रिमाइंडर|फोल्डर)${R}[^।.\n]{0,30}?${PAPER_DONE}`), 'sure'],
  ['changed', re(made(BOOK)), 'sure'],
  ['changed', re(made(CHANGE)), 'sure', /./],
  ['changed', re(gave('badal|jod|daal|dal|बदल|जोड|डाल')), 'sure', /./],
  ['changed', re(past('badla|badli|joda|jodi|daala|dala|daali|बदला|बदली|जोडा|जोडी|डाला|डाली')), 'sure', /./],
]
/** A form of doing in Hindi, in one of its two letters. Without any no rule above can match, and an English sentence is done with here. */
const MAY_BE_HINDI = new RegExp(W`[\u0900-\u097F]|(?:${GAVE.slice(2)}|${WENT}|bhej[aie]|hatay[aie]|mitaya|bana(?:ya|yi|i|ye)|likh[ai]|badl[ai]|jod[ai]|daali)${R}|${L}(?:kiya|kiye|ki|kari)${R}`, 'iu')
/** A thing that is kept outside the answer. Without one, "add kar diya" may be about a table in the answer. */
const OUTSIDE = re(W`${L}(?:tasks?|tickets?|projects?|calendar|events?|meetings?|appointments?|visits?|reminders?|folders?|files?|mails?|photos?|drawings?|documents?|register|status|record|portal|drive|टास्क|टिकट|प्रोजेक्ट|परियोजना|कैलेंडर|मीटिंग|बैठक|रिमाइंडर|फोल्डर|फाइल|फाइलें|मेल|फोटो|ड्राइंग|दस्तावेज|रजिस्टर|स्टेटस|रिकॉर्ड|विजिट|मुलाकात|पोर्टल)${R}`)

const WHO = re(W`${L}(?:(maine|maene|mainne|mene|meine|humne|hamne|mere dwara|hamare dwara|मैंने|मैने|हमने|मेरे द्वारा|हमारे द्वारा)|(?:aapne|tumne|usne|unhone|unhonne|inhone|isne|jisne|kisne|आपने|तुमने|उसने|उन्होंने|उन्होने|इन्होंने|इसने|जिसने|किसने)|([\p{L}\p{M}.]+) (?:ne|ने)|[\p{L}\p{M}.]+ (?:ke dwara|dwara|ki taraf se|ki or se|के द्वारा|द्वारा|की तरफ से|की ओर से))${R}`)
const ME = /^(?:main|mai|hum|ham|मैं|मै|हम)$/iu

const NOT = re(W`${L}(?:nahi|nahin|nahii|nhi|nai|na|mat|bina|नहीं|नही|न|मत|बिना)${R}`)
const NOT_NEXT = new RegExp(W`^(?: ${IS})? (?:nahi|nahin|nhi|nai|नहीं|नही)${R}`, 'iu')
const WHEN = re(W`${L}(?:agar|agr|yadi|jab|jaise hi|jab tak|अगर|यदि|जब|जैसे ही)${R}`)
const LATER = new RegExp(W`^ ?(?:ja[ay]*e?g[aei]|jayenge|jaenge|jaa?ye|jaa?e|hoga|hogi|honge|hota|hoti|jaata|jata|jaati|jati|जाएगा|जाएगी|जायेगा|जायेगी|जाएंगे|जाए|जाये|होगा|होगी|होता|होती|जाता|जाती)${R}`, 'iu')
const ASKS = new RegExp(W`\?\s*$|^(?:kya|क्या)${R}`, 'iu')
const A_DAY = re(W`${L}(?:\d{1,2} ?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|जन|फर|मार्च|अप्रै|मई|जून|जुला|अग|सित|अक्टू|नव|दिस)[\p{L}\p{M}]*|\d{1,2}[./-]\d{1,2}[./-]?\d{0,4}|kal|parson?|pichh?le|कल|परसों|पिछले)${R}`)
const TOLD_BY = re(W`(?:ke mutabik|ke anusa?ar|के अनुसार|के मुताबिक)|(?<!(?:baa?re|बारे) )(?:mein|me|में|ne|ने) (?:likha|bataya|kaha|लिखा|बताया|कहा)`)
/** Such a change stands in the answer itself. */
const IN_A_TABLE = re(W`${L}(?:table|list|column|row|taalika|talika|suchi|तालिका|टेबल|सूची|लिस्ट|कॉलम)${R}`)
const TO_READER = re(W`${L}(?:aapko|aap ko|apko|आपको|आप को)${R}`)
const FOR_YES = re(W`(?:aap(?:ke|ki|ka)|आपक[ेीा]) (?:approval|manjuri|manzoori|anumati|haan|ok|review|मंजूरी|अनुमति|हां|अप्रूवल)`)
const IN_ANSWER = re(W`${L}(?:neeche|niche|neche|upar|oopar|yahan|yahaan|नीचे|ऊपर|यहां)${R}`)
const has = (r: RegExp, s: string): boolean => s.search(r) >= 0

/** "Ritu ne jo estimate bheja tha, use …": Ritu only sent the estimate; what follows is somebody else's doing. */
const WHICH = re(W`[^,।]*${L}(?:jo|jise|jinhe|जो|जिसे|जिन्हें)${R}[^,।]*,`)
/** Whose doing the verb at this place is: whoever is named last before it. */
function whose(s: string, at: number): 'me' | 'other' | null {
  const last = [...s.slice(0, at).replace(WHICH, '').matchAll(WHO)].at(-1)
  return !last ? null : last[1] || ME.test(last[2] ?? '') ? 'me' : 'other'
}

function weigh(s: Sentence, all: string, m: RegExpExecArray, about: About, weight: Weight, needs: boolean): Weight | null {
  const end = m.index + m[0].length
  const lead = all.slice(0, m.index).split(/[,;।:–—]|(?<![\p{L}\p{M}])(?:lekin|magar|aur|phir|but|and|लेकिन|मगर|और|फिर)(?![\p{L}\p{M}])/iu).at(-1)!
  const part = lead + m[0]
  if (has(NOT, part) || NOT_NEXT.test(all.slice(end)) || LATER.test(all.slice(end)) || has(WHEN, lead) || ASKS.test(all)) return null
  if (needs && has(IN_A_TABLE, all) && !has(OUTSIDE, all)) return null
  // Written out by the person's name before "ne": the client, Ravi, "aapne".
  const who = whose(all, m.index + m[0].search(/\S+$/u))
  if (who === 'other') return null
  const byMail = has(re(`${L}(?:${MAIL})${R}`), all)
  if (about === 'sent' && (has(TO_READER, part) || has(FOR_YES, part))) return byMail ? 'open' : null
  // "Letter bana diya hai, neeche dekhiye": of a paper it may also be said afterwards.
  if (has(IN_ANSWER, about === 'file' || weight !== 'sure' ? all : part)) return weight === 'sure' ? 'open' : null
  if (who === 'me') return s.letter || above(s) === 'other' ? 'open' : needs && !has(OUTSIDE, all) ? 'open' : weight
  // "mail mein bata diya gaya hai" tells what a mail says.
  if (s.letter || above(s) === 'other' || has(TOLD_BY, all) || /(?:bata|बता).*(?:ga?y|गय|गई|गए)/iu.test(m[0]) || (about !== 'changed' && has(A_DAY, all.slice(0, end)))) return null
  return new RegExp(W`${WENT}$`, 'iu').test(m[0]) || above(s) === 'plain' || (needs && !has(OUTSIDE, all)) ? 'open' : weight === 'sure' ? 'likely' : 'open'
}

/** What was only read, found or worked out for the answer. */
const READING = /^(?:ke$|k$|के$|kho?l|खोल|pa?dh|parh|scan|khoj|gin|naap|hisa?ab|jod kar|total|calculat|dekh|sama?jh|mil|jaa?n?ch|check|compare|nikaa?l|dhoo?n?dh|pata|sun|soch|paa?|review|analy|summar|padta|पढ|देख|समझ|मिल|जांच|चेक|कंपेयर|तुलना|निकाल|ढूंढ|पता|सुन|सोच|पा$|समीक्षा|विश्लेषण|सारांश|खोज|स्कैन|गिन|हिसाब|नाप)/iu
/** "kar diya" and "kardiya", but not the "li" of "khali". */
const APART = W`(?: ${GAVE.slice(2)}|(?:diya|dia|diye|liya|liye|दिया|दिए|लिया|लिए))`
const FINISHED = re(W`${L}([\p{L}\p{M}]+)(?: (?:kar|kr|karke|de|kiya|kiye|ki|कर|करके|दे|किया|किए|की))?(?:${APART}(?: ${WENT})?| (?:ja|jaa|जा) (?:chuka|chuki|chuke|चुका|चुकी|चुके)| (?:ho|हो) ?(?:${WENT}|chuka|chuki|chuke|चुका|चुकी|चुके)| (?:kiya|kiye|ki|किया|किए|की) (?:${WENT}|${IS}))(?: ${IS})?${R}`)
/** "maine … bataya hai": with "I" in front, any doing word at the end. */
const I_AT_END = re(W`${L}([\p{L}\p{M}]{3,}(?:a|i|e|ा|ी|े|या|यी|ई|ए)) ${IS}${R}`)
/** "mail mein bata diya gaya hai": told by a paper. */
const IN_A_PAPER = re(W`${L}(?:${MAIL}|letter|report|tender|notice|file|drawing|पत्र|रिपोर्ट|टेंडर|निविदा|नोटिस|फाइल|ड्राइंग) (?:mein|me|में)${R}|${L}(?:us|is|jis|un|in|jin)(?:me|mein)${R}|${L}[उइज](?:स|न|िस|िन)में${R}`)
/** "maine drawing upload ki". */
const I_DID = re(W`${L}([\p{L}\p{M}]{3,}) (?:kiya|kiye|ki|kari|किया|किए|किये|की)(?=\s*[।.!]*\s*$|,)`)
/** The wide net for Hindi (see claim-words.ts). */
export function wideInHindi(s: Sentence): Hit[] {
  const all = plainHindi(s.mask)
  if (ASKS.test(all) || (has(IN_A_TABLE, all) && !has(OUTSIDE, all)) || has(IN_ANSWER, all) || has(WHEN, all)) return []
  const hits = [...[...all.matchAll(FINISHED)].map((m) => ({ m, me: false })), ...[I_AT_END, I_DID].flatMap((r) => [...all.matchAll(r)].map((m) => ({ m, me: true })))]
  return hits.flatMap(({ m, me }): Hit[] => {
    const who = whose(all, m.index + 1)
    const end = m.index + m[0].length
    const lead = all.slice(0, m.index).split(/[,;।:–—]/u).at(-1)!
    if (who === 'other' || (me && whose(lead + m[0], lead.length + 1) !== 'me') || `${lead.trim().split(' ').slice(-2).join(' ')} ${m[0].trim()}`.split(' ').some((w) => READING.test(w)) || has(NOT, lead + m[0]) || NOT_NEXT.test(all.slice(end)) || LATER.test(all.slice(end))) return []
    if (who !== 'me' && (has(A_DAY, all.slice(0, end)) || has(TOLD_BY, all) || has(IN_A_PAPER, all))) return []
    return [{ about: /^(?:bata|bhej|batay|bol|suchit|soochit|बता|भेज|बोल|सूचित|पठा)/iu.test(m[1]!) ? 'sent' : 'changed', weight: 'open', wide: true, verb: m[0].trim().toLowerCase(), at: m.index }]
  })
}

export function claimsInHindi(s: Sentence): Hit[] {
  if (!MAY_BE_HINDI.test(s.mask)) return []
  const all = plainHindi(s.mask)
  return FORMS.flatMap(([about, r, weight, needs]) => [...all.matchAll(r)].flatMap((m) => {
    const w = weigh(s, all, m, about, weight, needs !== undefined)
    return w ? [{ about, weight: w, verb: m[0].trim().toLowerCase(), at: m.index }] : []
  }))
}

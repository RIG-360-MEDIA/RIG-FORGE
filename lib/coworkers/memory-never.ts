/**
 * What is never learned (HE2): "the site does not work", noted on a bad day, spoils every later job. Also guesses and
 * what is only so today. Checked here by code, in English, Hindi and Hindi in English letters: the wish in the question
 * to the model is not enough. What a person types on the page is theirs and is not checked.
 */
const B = String.raw`(?<![\p{L}\p{N}\p{M}])`
const E = String.raw`(?![\p{L}\p{N}\p{M}])`
const near = (a: string, b: string, gap = 60): string => `${B}(?:${a})${E}[^.!?।\\n]{0,${gap}}?${B}(?:${b})${E}`

/** Things of the machine. A building site is not one: "the site is closed on Sunday" is worth knowing. */
const THINGS = String.raw`web ?sites?|web ?pages?|(?:tender|government|govt|bank|company) (?:site|page)|portals?|tools?|connections?|connectors?|log ?ins?|servers?|links?|apps?|chrome|browser|computer|laptop|internet|network|e-?mail|gmail|search|google|drive|uploads?|downloads?|memory|coworkers?|api|captcha`
const THINGS_HI = 'वेबसाइट|वेब साइट|साइट|पोर्टल|टूल|कनेक्शन|लॉगिन|सर्वर|लिंक|ऐप|ब्राउज़र|ब्राउजर|कंप्यूटर|इंटरनेट|नेटवर्क|ईमेल|मेल|सर्च|अपलोड|डाउनलोड|कैप्चा'
const FAILS = String.raw`(?:(?:does|do|did|is|are|was|were|could|will|would)(?: not|n['’]?t)|can['’]?t|can not)(?: be)?(?: \p{L}+)? (?:work|working|open|opened|opening|load|loading|loaded|respond|responding|available|reachable|reached|found|there|connect|connected|connecting|support|supported|accessible|accessed|used|usable|run|running)|cannot(?: be)? (?:work|open|opened|load|loaded|reach|reached|found|used|accessed|connect|connected|run)|(?:is|are|was|were) (?:down|broken|offline|dead|unavailable|unreachable|missing|blocked|too slow|very slow)|not working|not available|not found|fail(?:s|ed)?(?: to \p{L}+)?|times? out|timed out|(?:gives?|gave|shows?|showed|throws?) (?:an |a )?(?:error|404|500|503)|crash(?:es|ed)?`
const FAILS_LATIN = String.raw`(?:nahi|nahin|nai)\s+(?:chal|khul|mil|aa|ho|kaam|load|lag|connect|open)\p{L}*|(?:chal|khul|mil|kaam|load|open|connect)\p{L}*\s+(?:kar\s+)?(?:nahi|nahin|nai)|band\s+(?:hai|tha|thi|ho|pada)|kharab|down\s+(?:hai|tha|thi)|error\s+(?:aa|de|dikha)\p{L}*|atak\p{L}*`
const FAILS_HI = String.raw`(?:नहीं|नही)\s+(?:चल|खुल|मिल|आ|हो|काम|लोड|कनेक्ट|ओपन)[\p{L}\p{M}]*|(?:चल|खुल|मिल|काम|लोड)[\p{L}\p{M}]*\s+(?:कर\s+)?(?:नहीं|नही)|बंद\s+(?:है|था|थी|हो|पड़ा|पड़ी)|ख़?राब|एरर|डाउन`
const BROKEN = [
  near(THINGS, FAILS), near(FAILS.replace('fail(?:s|ed)?(?: to \\p{L}+)?', 'fail(?:s|ed)? to (?:open|load|reach|connect)'), THINGS, 25), near(`${THINGS}|site`, FAILS_LATIN), near(THINGS_HI, FAILS_HI), near(THINGS_HI, FAILS_LATIN), near(THINGS, FAILS_HI),
  // "Site" alone, only with what no building does.
  near('site', String.raw`(?:does|did|is|was)(?: not|n['’]?t) (?:load|loading|respond|responding|work|working|reachable)|(?:is|was) down|not working|not loading|fail(?:s|ed)? to load|timed out`, 25),
  String.raw`${B}(?:could not|couldn['’]?t|cannot|can['’]?t|unable to|was not able to) (?:open|reach|load|access|connect to|log ?in(?:to)?|find)${E}`,
]
/** Only so now, or only a guess. */
const FLEETING = [String.raw`${B}(?:right now|at the moment|just now|for now|currently (?:busy|away|out)|today only|this time only|only this time|only today|abhi ke liye|sirf aaj|filhaal|philhal|is baar)${E}`, 'अभी के लिए|सिर्फ आज|सिर्फ़ आज|फिलहाल|फ़िलहाल|इस बार']
const GUESS = [String.raw`${B}(?:probably|perhaps|maybe|may be|might be|i think|i guess|i assume|assumed|seems?|appears? to|looks like|presumably|not sure|unclear|shayad|lagta hai|ho sakta hai|mujhe lagta)${E}`, 'शायद|लगता है|हो सकता है']
const any = (list: readonly string[]): RegExp => new RegExp(list.join('|'), 'iu')
const LISTS: ReadonlyArray<readonly ['broken' | 'fleeting' | 'guess', RegExp]> = [['broken', any(BROKEN)], ['fleeting', any(FLEETING)], ['guess', any(GUESS)]]

/** Why this is not worth keeping, or null. */
export function neverLearn(text: string): 'broken' | 'fleeting' | 'guess' | null {
  const t = text.slice(0, 5000).replace(/\s+/g, ' ')
  return LISTS.find(([, re]) => re.test(t))?.[0] ?? null
}
/** The same list in words, for the question to the model. */
export const NEVER_IN_WORDS = 'Never keep: that a site, tool, file or connection does not work or was not found; what is only so today or this once; a guess; what you tried; passwords, codes or id numbers; health, faith, money or family matters nobody asked you to remember.'

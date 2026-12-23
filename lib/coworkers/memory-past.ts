/**
 * Does the message ask about something from before (OC3)? Then the program looks in the person's older talks itself,
 * before the model answers: "what did we decide last week" must not be answered from nothing. Seen by code, in English,
 * Hindi and Hindi in English letters. Too often is harmless: it only adds what was found.
 */
import { subjectOf } from './memory-pick'
import { wordsOf } from './memory-sound'

const PAST: readonly RegExp[] = [
  /\b(?:what|when|which|who|whom|where|how much|how many|how|why)\b[^.!?\n]{0,40}?\b(?:did|had|have|was|were)\b[^.!?\n]{0,20}?\b(?:we|i|you|us)\b/iu,
  /\b(?:did|have|had)\s+(?:we|i|you)\b[^.!?\n]{0,60}\b(?:already|before|earlier|last|yet|ever|decide|decided|agree|agreed|quote|quoted|send|sent|say|said|tell|told|choose|chosen|promise|promised|finish|finished|make|made|write|written)\b/iu,
  /\b(?:last|previous|earlier)\s+(?:time|week|month|year|quote|quotation|offer|letter|mail|email|talk|chat|job|version|discussion|decision)\b|\bthe other day\b|\bas (?:we )?(?:discussed|decided|agreed|before)\b|\bwe (?:discussed|decided|agreed|talked about|quoted)\b|\bremind me (?:what|when|who|how|which)\b|\bdo you remember\b/iu,
  /\b(?:carry on|continue|go on|pick up|resume)\b[^.!?\n]{0,12}\b(?:with|where|from|on)\b/iu,
  /\b(?:pichh?l[eia]|pichh?alee?|gu?zisht[ae])\s+(?:hafte|hafta|mahine|mahina|baar|saal|week|month|time|letter|quotation|mail)\b|\b(?:kya|kab|kitna|kitne|kitni|kaunsa|kaun|kisko|kis|kaise)\b[^.!?\n]{0,60}\b(?:tha|thi|the)\b|\b(?:tay|decide|final|fix)\s+(?:kiya|kiye|hua|hui)\b|\bjah?an\s+(?:chh?oda|chh?ora|ruke?)\b|\baage\s+(?:badh?a|badh|jaari|karo)\w*|\b(?:wahi|wahin|vahi|vahin)\s+se\b|\byaad hai\b/iu,
  /पिछल[ेीा]\s+(?:हफ्ते|हफ़्ते|सप्ताह|महीने|बार|साल|पत्र|कोटेशन|मेल)|(?:क्या|कब|कितना|कितने|कितनी|कौन|किसको|किसे|कैसे)[^.!?।\n]{0,60}(?:था|थी|थे)(?![\p{L}\p{M}])|(?:तय|फाइनल|फ़ाइनल)\s+(?:किया|हुआ|की)|जहाँ\s+छोड़ा|जहां\s+छोड़ा|आगे\s+बढ़|जारी\s+रख|याद\s+है|वहीं\s+से/iu,
]
/** A nod: it says yes, thanks or "go on", and nothing to look for. */
const NODS = new Set(wordsOf(`continue proceed done great good fine sure perfect nice super yes yep yeah cool right correct agreed welcome noted go on ahead carry lot much
  chalo chalega chalegi badhiya badiya sahi bilkul zaroor zarur jaari jari rakho rakhiye rakhna aage badho badhao shabash mast bas hogaya
  चलो चलेगा बढ़िया सही बिलकुल बिल्कुल ज़रूर जारी रखो रखिए रखना आगे बढ़ो बढ़ाओ शाबाश बस`))
export const saysNothing = (text: string): boolean => { const w = subjectOf(text.slice(0, 200)); return text.length <= 120 && w.every((x) => NODS.has(x)) }

export const asksAboutPast = (text: string): boolean => { const t = text.slice(0, 2000); return PAST.some((re) => re.test(t)) }

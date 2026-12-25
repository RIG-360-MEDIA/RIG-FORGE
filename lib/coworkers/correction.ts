/**
 * Did the person correct the work, or only go on? Found by the words they use, in English, Hindi and Hindi in English
 * letters. It only counts how well a way of working does and when to offer to keep one, so a wrong guess costs little:
 * when in doubt it says no.
 */
const WRONG: readonly RegExp[] = [
  /\b(?:wrong|incorrect|not (?:right|correct|what i (?:asked|wanted|meant)|like (?:this|that))|mistake|mistakes|error in|inaccurate|that's not|that is not|this is not)\b/i,
  /\byou (?:forgot|missed|left out|skipped|ignored|did(?:n't| not)|have(?:n't| not)|should(?:n't| not)? have|misread|mixed up)\b/i,
  /\b(?:redo|do it again|once more, but|try again with|fix (?:this|that|it|the)|correct (?:this|that|it|the)|still (?:wrong|missing|not))\b/i,
  /\b(?:should (?:be|have been|say|read)|instead of|rather than|not .{1,40}, but|i said|i told you|as i said|next time|from now on|always (?:use|put|write|add|check)|never (?:use|put|write|add))\b/i,
  /\b(?:is|are|was|were) missing\b|\bmissing (?:the|a|an)\b/i,
  /गलत|ग़लत|सही नहीं|ठीक नहीं|भूल गए|भूल गये|छूट गया|छूट गई|छोड़ दिया|फिर से (?:करो|करें|बनाओ|बनाएँ|लिखो)|दोबारा|दुबारा|ऐसा नहीं|यह नहीं|सुधार|की जगह|के बजाय|अगली बार|मैंने कहा था/u,
  /\b(?:galat|ghalat|sahi nahi|theek nahi|thik nahi|bhool ga(?:ye|e|ya)|chhoo?t ga(?:ya|yi|ye)|chhod diya|phir se (?:karo|karein|banao|likho)|dobara|dubara|aisa nahi|yeh nahi|sudhar|ki jagah|ke bajay|agli baar|maine kaha tha|maine bola tha)\b/i,
]
/** A thank-you, a new wish or a question, even when one of the words above stands in it. */
const FINE: readonly RegExp[] = [
  /^(?:thanks|thank you|great|perfect|good|nice|ok(?:ay)?|well done|very good|excellent|धन्यवाद|शुक्रिया|बहुत अच्छा|बढ़िया|ठीक है|shukriya|dhanyavaad|bahut (?:accha|badhiya)|badhiya|theek hai|thik hai)\b[^]{0,60}$/iu,
  /\b(?:nothing|not|isn't|is not) (?:is )?wrong\b|\bno (?:mistakes?|errors?)\b|\bwhat is wrong with\b|\bcheck (?:it |this |them )?for (?:mistakes|errors)\b|\bfind (?:the |all )?(?:mistakes|errors)\b|कोई गलती नहीं|koi galti nahi/iu,
]

/** The person wants a way of working kept: "save this as a skill", "agli baar bhi aise". */
export const wantsKept = (text: string): boolean => /\b(?:skill|way of working|(?:save|keep|remember|note) (?:this|it|that|how)|next time|from now on|every time|yaad rakh\w*|agli baar|hamesha (?:aise|aisa))\b|याद रख|अगली बार|हमेशा ऐस/iu.test(text.normalize('NFC').slice(0, 4000))

export function isCorrection(text: string): boolean {
  const t = text.normalize('NFC').trim()
  if (t === '' || t.length > 4000) return false
  if (FINE.some((r) => r.test(t))) return false
  return WRONG.some((r) => r.test(t.slice(0, 600)))
}

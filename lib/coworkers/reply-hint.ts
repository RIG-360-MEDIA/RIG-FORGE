/**
 * What does an answer seem to say? Only a hint, from plain words: "approved" with a condition, a "no" or a question near it is
 * called unclear. The person always sees the sentence itself and decides.
 */
export type Hint = 'approved' | 'declined' | 'unclear'

const L = '(?<![\\p{L}\\p{M}])'
const R = '(?![\\p{L}\\p{M}])'
const any = (words: string): RegExp => new RegExp(`${L}(?:${words})${R}`, 'iu')
/** These hold a "no" and mean yes. */
const NO_OBJECTION = /(?<![\p{L}\p{M}])(?:no (?:further )?(?:objections?|issues?|comments?)|koi (?:aitraa?z|aapatti|dikkat) nah(?:i|in|ee)|कोई (?:आपत्ति|एतराज़|ऐतराज|दिक्कत) नहीं)(?![\p{L}\p{M}])/giu
const YES = any('approved?|approval (?:is )?(?:given|granted)|go ahead|(?:please |can |may )?proceed|accept(?:ed)?|agreed?|confirm(?:ed)?|sanctioned|looks? (?:good|fine|ok|okay)|(?:ok|okay|fine) (?:with|for|from) (?:me|us|my side|our side)|man?joo?r|manzoo?r|sw[ie]e?krit|anumodit|(?:theek|thik) hai|(?:kar|bhej) (?:do|dijiye|dijiyega)|aage badh(?:o|iye|ein)|स्वीकृत|स्वीकार|मंज़ूर|मंजूर|अनुमोदित|ठीक है|कर दो|कर दीजिए|कर दीजिये|आगे बढ़(?:ें|िए|ो)')
const NO = any('not|cannot|can.?t|won.?t|don.?t|didn.?t|isn.?t|never|reject(?:ed)?|declin(?:e|ed)|disapproved?|refused?|on hold|hold (?:it|this|off|on)|stop|wait|na ?man[zj]oo?r|as?w[ie]e?krit|nah(?:i|in|ee)|mat|ruk(?:o|iye|en|ein)?|अस्वीकृत|नामंज़ूर|नामंजूर|नहीं|नही|मत|रुक(?:ो|िए|ें)?')
/** A condition, a question, something still to come, or somebody else's yes. */
const BUT = any('nobody|no one|none|but|however|if|unless|until|till|subject to|provided|providing|after|once|except|excluding|pending|only|will|shall|would|could|should|to be|yet|awaiting|waiting|for (?:your |the )?approval|has (?:he|she|he or she) approved|lekin|magar|agar|yadi|jab ?tak|ke baad|sirf|kya|लेकिन|मगर|परंतु|परन्तु|अगर|यदि|बशर्ते|जब तक|के बाद|सिर्फ|केवल|क्या')

const GREETING = /^(?:(?:dear|hi|hello|hey|namaste|namaskar|respected|good (?:morning|afternoon|evening))(?:[\s,].{0,40})?|sir|madam|sir\/madam|नमस्ते.{0,30}|नमस्कार.{0,30}|प्रिय .{0,40}|आदरणीय .{0,40})[,!.\s]*$/iu
const sentences = (text: string): string[] => text.split(/\n+|(?<=[.!?।])\s+/u).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => /[\p{L}\p{N}]/u.test(s) && !GREETING.test(s))

export function hintOf(text: string): { hint: Hint; sentence: string } {
  const all = sentences(text).slice(0, 60)
  const told = all.map((s) => {
    const p = s.replace(NO_OBJECTION, ' go ahead ')
    return { s, yes: YES.test(p), no: NO.test(p), but: BUT.test(p) || s.includes('?') }
  })
  const yes = told.find((x) => x.yes && !x.no)
  const no = told.find((x) => x.no)
  const said = no && (!yes || told.indexOf(no) < told.indexOf(yes)) ? no : yes ?? no ?? told[0]
  // "Approved. But change the slab first.": the second sentence counts too.
  const hint: Hint = yes && !no && !told.some((x) => x.but) ? 'approved' : no && !yes && !no.but && /(?:approv|accept|agree|proceed|go ahead|man?j|manz|krit|reject|declin|disapprov|refus|hold|स्वीक|मंज|अनुमोद|कर दो)/iu.test(no.s) ? 'declined' : 'unclear'
  return { hint, sentence: (said?.s ?? '').slice(0, 400) }
}
/** Does the person wait for a yes, or for any answer? */
export const wantsYes = (quote: string): boolean => any('approval|approves?|approved|sanction|go-?ahead|sign-?off|man?joo?ri|man[zj]oo?r[iy]?|sw[ie]e?kriti|anumodan|स्वीकृति|मंज़ूरी|मंजूरी|अनुमोदन|अनुमति').test(quote)

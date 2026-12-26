/**
 * Does a fact say the opposite of its own quote? "May not join as a group" must never become "may join as a group".
 * Words of denial and of condition are compared on both sides, in English, Hindi and Hindi in English letters.
 * Plain words only, no model: it finds a lost or added "not", and leaves finer meaning to a reader.
 */
import { plainWords } from './values'

const NOT = new Set(['not', 'no', 'never', 'none', 'neither', 'nor', 'non', 'without', 'cannot', 'nahi', 'nahin', 'nai', 'mat', 'bina', 'नहीं', 'नही', 'नहिं', 'मत', 'न', 'ना', 'बिना'])
/** These stand behind the word they deny, or before it. */
const HINDI = new Set(['nahi', 'nahin', 'nai', 'mat', 'bina', 'नहीं', 'नही', 'नहिं', 'मत', 'न', 'ना', 'बिना'])
/** "Not later than": only this one word is denied. */
const COMPARES = new Set(['later', 'less', 'more', 'fewer', 'earlier', 'lower', 'higher', 'greater', 'exceed', 'exceeds', 'exceeding', 'below', 'above', 'beyond', 'before', 'after', 'under', 'over'])
/** Another way to say no. The side that has one is not taken for a yes. */
const REFUSES = /(?<!\p{L})(?:prohibit|forbid|bar(?:red|s)\b|ban(?:ned|s)?\b|reject|refus|disallow|exclud|exempt|waive|free\b|nil\b|zero\b|invalid|ineligib|unable|un(?:opened|acceptable)|non-|वर्जित|निषेध|निषिद्ध|प्रतिबंध|अस्वीकार|अमान्य|रद्द|मुफ्त|नि(?:ः|:)?[शष]ुल्क|nih?\s?shulk|शून्य|अयोग्य|mana\b|radd\b|muft\b)/u
const CONDITION = /(?<!\p{L})(?:except(?:ing|ion)?|unless|only (?:if|when|after|with)|other than|excluding|barring|save for|सिवाय|के अलावा|को छोड़कर|छोड़कर|जब तक|तभी|केवल यदि|केवल तब|siwa(?:y|ye|i)?|ke alawa|chh?od ?kar|jab tak|tabhi|sirf tab|sirf agar)(?![\p{L}\p{M}])/u
/** The claim may put the condition in other words. */
const LIMITED = /(?<!\p{L})(?:except|unless|only|if|when|until|provided|apart|but|exclud|other than|सिवाय|अलावा|छोड़कर|जब|तभी|केवल|यदि|अगर|siwa|alawa|chh?od|jab|tabhi|sirf|agar|exception)/u
const FILLERS = new Set(('the a an any be been being is are was were am do does did has have had to of for in on at by as it its this that these those will would shall should must can could may might also yet ever all such under circumstances case and or if with from there their they we you he she which who whom ' +
  'है हैं था थी थे हो होगा होगी होंगे की का के को में से पर ने भी ही तो यह वह कोई किसी एक और या जा जाए जाएगा जाएगी जाएंगे जाएंगी जायेगा जायेगी सकता सकती सकते किया किए की गई गया गए कर करें किसी भी रूप hai hain ho hoga hogi honge ka ke ki ko mein me se par bhi hi to koi ek aur ya ja jaye jayega jayegi jayenge sakta sakti sakte kiya kiye gaya gayi kar kare karen').split(' '))
/** Leave to do a thing. What matters is the thing. */
const LEAVE = new Set(['allow', 'permit', 'able', 'eligib', 'entitl', 'possibl', 'need', 'requir', 'अनुमति', 'संभव', 'ज़रूरी', 'आवश्यक', 'anumati', 'zaruri'])

const stem = (w: string): string => {
  const s = w.length > 4 ? w.replace(/(?:ings?|ed|able|ible|es|s|ly)$/, '') : w.replace(/(?<=\p{L}{3})s$/u, '')
  return (s.length < 3 ? w : s).replace(/([a-z])\1$/, '$1').replace(/(?<=[a-z]{3})e$/, '')
}
const tokens = (s: string): string[] => s.match(/[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)?|\d[\d.,/:-]*/gu) ?? []
const matters = (w: string): boolean => !FILLERS.has(w) && !NOT.has(w) && !/^\d/.test(w) && !w.endsWith("n't")
const content = (words: readonly string[]): Set<string> => new Set(words.filter(matters).map(stem).filter((w) => !COUNTED.has(w)))
/** What is only counted says nothing that can be turned: "60 days". */
const COUNTED = new Set(['day', 'week', 'month', 'year', 'hour', 'minut', 'metr', 'meter', 'feet', 'percent', 'rupe', 'rs', 'दिन', 'माह', 'महीने', 'वर्ष', 'साल', 'मीटर', 'प्रतिशत'])
/** Papers that carry a "no" in their name. "No certificate was issued" is none of them. */
const NAMES = /\bno[ -](objection|dues?|claims?|deviation|encumbrance|demand|liability|default|litigation|arrears|relationship)[ -](certificates?|cert\b|letters?|bonus|declaration|statement|undertaking|affidavit)/g
const denies = (w: string): boolean => NOT.has(w) || /n't$/.test(w)

interface Denial { /** What is denied. */ of: Set<string>; /** All that stands in the same part of the sentence. */ near: Set<string> }
function denials(text: string): Denial[] {
  // "No. 14" is a number, "not only" is no denial.
  const s = text.replace(/\bno(?:\.|(?= ?\d))|\bnos\b\.?/g, ' ').replace(/\bnot only\b/g, ' ').replace(/\bnon-/g, 'non ')
  return s.split(/[.;:!?।|](?=\s|$)|,(?=\s)|(?<![\p{L}\p{M}])(?:and|but|while|और|लेकिन|परन्तु|परंतु|किन्तु|किंतु|तथा|एवं|aur|lekin|magar|par)(?![\p{L}\p{M}])/u).flatMap((part) => {
    const w = tokens(part)
    const near = content(w)
    return w.flatMap((x, i): Denial[] => {
      if (!denies(x)) return []
      const after = w.slice(i + 1)
      if (after[0] !== undefined && COMPARES.has(after[0])) return [{ of: new Set([after[0]]), near: new Set([after[0]]) }]
      const next = (list: readonly string[], most: number): string[] => {
        const out: string[] = []
        for (const y of list) { if (!matters(y)) continue; out.push(stem(y)); if (!LEAVE.has(stem(y)) && --most === 0) break }
        return out
      }
      // English denies what follows; Hindi mostly what stands just before.
      return [{ of: new Set(HINDI.has(x) ? [...next(w.slice(0, i).reverse(), 1), ...next(after, 1)] : next(after, 1).length > 0 ? next(after, 1) : next(w.slice(0, i).reverse(), 1)), near }]
    })
  })
}

/** A fact and its quote are short. What is longer is not compared to its end. */
const MOST = 2000
const HINDI_LETTERS = /[\u0900-\u097f]/
/** Is there a denial in `a` about something that `b` says too, without denying it? */
function lost(a: string, b: string): boolean {
  if (REFUSES.test(b)) return false
  const [there, words, raw] = [denials(b), content(tokens(b)), new Set(tokens(b))]
  // Two languages share no words. Then all that can be seen is that one side denies and the other does not.
  if (HINDI_LETTERS.test(a) !== HINDI_LETTERS.test(b)) return denials(a).length > 0 && there.length === 0 && words.size > 0
  const said = [...words].filter((w) => !LEAVE.has(w))
  return denials(a).some((d) => {
    const about = [...d.of].some((w) => words.has(w) || raw.has(w)) || (said.length > 0 && said.every((w) => d.near.has(w)))
    return about && !there.some((t) => [...d.of].some((w) => t.near.has(w)) || [...t.of].some((w) => d.near.has(w)))
  })
}

/** "Allowed", when the page says "allowed only if registered". */
function unlimited(a: string, b: string): boolean {
  if (LIMITED.test(b)) return false
  const words = content(tokens(b))
  const other = HINDI_LETTERS.test(a) !== HINDI_LETTERS.test(b)
  return a.split(/[.;!?।](?=\s|$)/).some((part) => CONDITION.test(part) && words.size > 0 && (other || [...content(tokens(part))].some((w) => words.has(w))))
}

const plain = (s: string): string => plainWords(s.slice(0, MOST)).replace(NAMES, '$1 $2')
/** True when one side denies what the other says plainly. */
export function deniesOther(claim: string, quote: string): boolean {
  const [c, q] = [plain(claim), plain(quote)]
  return lost(q, c) || lost(c, q)
}
/** True when one side denies or limits what the other says plainly. A hint, not a proof: ask again, and show the quote. */
export function saysOpposite(claim: string, quote: string): boolean {
  const [c, q] = [plain(claim), plain(quote)]
  return deniesOther(claim, quote) || unlimited(q, c) || unlimited(c, q)
}

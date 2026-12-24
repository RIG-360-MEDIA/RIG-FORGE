/**
 * Dictated words may be tidied by the model, and this code decides whether they still say the same (PJ4). It allows only:
 * commas, full stops and capital letters, sounds like "um" left out, a word said twice in a row said once, and "a" or
 * "the". Numbers, days, names, "not" and every other word must stand there as they were spoken, in the same order.
 * If anything else differs, the words stay as they were spoken.
 */
const nfc = (w: string): string => w.normalize('NFC')
const setOf = (words: string): ReadonlySet<string> => new Set(words.split(' ').map(nfc))
/** Only sounds and phrases that carry nothing. "Like", "right" and "well" are not here: they can be words of the job. */
const SOUNDS = setOf('um umm ummm uh uhh uhm er erm hmm hmmm mm mmm hm actually basically अं उम उम्म हम्म')
const PHRASES = ['you know', 'i mean'].map((p) => p.split(' '))
const SMALL = setOf('a an the')
const NUMBERS = setOf(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand lakh lakhs crore crores million billion half quarter dozen double triple point first second third fourth fifth ' +
  'ek do teen char chaar paanch panch chhe che saat aath nau das gyarah barah bees tees chalis pachas saath sattar assi nabbe sau hazaar hazar karod aadha dedh dhai sava sadhe paune ' +
  'शून्य एक दो तीन चार पाँच पांच छह छः सात आठ नौ दस बारह बीस तीस चालीस पचास साठ सत्तर अस्सी नब्बे सौ हज़ार हजार लाख करोड़ आधा डेढ़ ढाई सवा साढ़े पौने')
const DAYS = setOf('monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december today tomorrow yesterday tonight aaj kal parso parson somvar mangalvar budhvar guruvar shukravar shanivar ravivar आज कल परसों सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार')
const NOT = setOf('not no never none nothing without cannot nahi nahin mat bina na नहीं नही मत बिना न ना')

/** 1,20,000 and 120,000 are one number. "1,2" are two. */
const GROUPED = /^[-+]?\p{N}{1,3}(?:,\p{N}{2,3})*,\p{N}{3}(?:\.\p{N}+)?$/u
/** Words, numbers and the signs that belong to an amount. "Don't" is "do not". */
export function piecesOf(text: string): string[] {
  const flat = nfc(text).toLowerCase().replace(/[’‘]/g, "'").replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/\bcan't\b|\bcannot\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not')
  return (flat.match(/[-+]?\p{N}(?:[\p{N},.:/-]*\p{N})?|[%₹$€£]|\p{L}[\p{L}\p{M}\p{N}']*/gu) ?? []).map((w) => (GROUPED.test(w) ? w.replace(/,/g, '') : w.replace(/'+$/, '')))
}
const fixed = (w: string): boolean => /[\p{N}%₹$€£]/u.test(w) || NUMBERS.has(w) || DAYS.has(w) || NOT.has(w)

/** Which words of `a` and of `b` have no partner in the other, in the longest row of words both share. */
function apart(a: readonly string[], b: readonly string[]): { gone: number[]; added: number[] } {
  const w = b.length + 1
  const t = new Uint16Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!)
  const out = { gone: [] as number[], added: [] as number[] }
  let [i, j] = [0, 0]
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++ } else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) out.gone.push(i++)
    else out.added.push(j++)
  }
  while (i < a.length) out.gone.push(i++)
  while (j < b.length) out.added.push(j++)
  return out
}

export const MOST_SPOKEN = 4000
/** Sentences and lists of a talk stay what they were; only one thing may be a new line. */
const WILD = /[*_#`<>|{}\[\]\\]|https?:/i
export type Doubt = 'empty' | 'too-long' | 'signs' | 'numbers' | 'names' | 'words'
/** Null: it says the same. `names`: the people, projects and words of this person's list. */
export function doubtAbout(spoken: string, tidy: string, names: readonly string[] = []): Doubt | null {
  if (tidy.trim() === '') return 'empty'
  if (tidy.length > spoken.length * 1.3 + 40) return 'too-long'
  if (WILD.test(tidy) && !WILD.test(spoken)) return 'signs'
  const [a, b] = [piecesOf(spoken), piecesOf(tidy)]
  if (a.filter(fixed).join(' ') !== b.filter(fixed).join(' ')) return 'numbers'
  const count = (all: readonly string[], n: readonly string[]): number => all.filter((_, i) => n.every((x, k) => all[i + k] === x)).length
  for (const n of names) { const p = piecesOf(n); if (p.length > 0 && count(a, p) !== count(b, p)) return 'names' }
  const { gone, added } = apart(a, b)
  if (added.some((j) => !SMALL.has(b[j]!))) return 'words'
  const out = new Set(gone)
  const nothing = (i: number): boolean => {
    const w = a[i]!
    if (SOUNDS.has(w) || SMALL.has(w)) return true
    if (PHRASES.some((p) => p.some((x, k) => x === w && p.every((y, m) => a[i - k + m] === y && out.has(i - k + m))))) return true
    // Said twice in a row, one to four words long: once is enough.
    for (let size = 1; size <= 4; size++) for (const step of [size, -size]) {
      for (let from = i - size + 1; from <= i; from++) if (from >= 0 && from + step >= 0 && Array.from({ length: size }, (_, k) => k).every((k) => a[from + k] !== undefined && a[from + k] === a[from + step + k] && !out.has(from + step + k))) return true
    }
    return false
  }
  return gone.every(nothing) ? null : 'words'
}

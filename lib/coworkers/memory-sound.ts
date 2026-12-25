/**
 * How a word sounds, made by code. The same word is typed in many ways here: "chhat", "chat" and "छत", "meeting" and
 * "mitting". Each word is brought to one plain form, which is stored beside the note. No model is asked.
 */
import { noJoiners } from './letters'

const HINDI = /[\u0900-\u097F]/
/** Stands before a key that came from Hindi letters: only between the two scripts may vowels be left out of the count. */
const FROM_HINDI = '~'

const SIGNS: Readonly<Record<string, string>> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ii', उ: 'u', ऊ: 'uu', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e', ऎ: 'e', ऒ: 'o',
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h',
}
const VOWEL_SIGNS: Readonly<Record<string, string>> = { '\u093E': 'aa', '\u093F': 'i', '\u0940': 'ii', '\u0941': 'u', '\u0942': 'uu', '\u0943': 'ri', '\u0945': 'e', '\u0947': 'e', '\u0948': 'ai', '\u0949': 'o', '\u094B': 'o', '\u094C': 'au' }
const NO_VOWEL = '\u094D'
/** The short "a" that Hindi does not write. It is kept apart until it is clear which ones are spoken. */
const HUSHED = 'ə'
const isConsonant = (c: string | undefined): boolean => c !== undefined && c >= 'क' && c <= 'ह'

/** Hindi letters to the English letters people type for them. */
function spelled(word: string): string {
  // A dot below makes a new letter: the hard d that is typed as d, z and f.
  const w = [...word.normalize('NFD').replace(/ज\u093C/g, 'z').replace(/\u093C/g, '')]
  let out = ''
  for (const [i, c] of w.entries()) {
    const next = w[i + 1]
    if (isConsonant(c)) out += (SIGNS[c] ?? '') + (next !== undefined && (next in VOWEL_SIGNS || next === NO_VOWEL) ? '' : HUSHED)
    else if (c === 'z') out += next !== undefined && (next in VOWEL_SIGNS || next === NO_VOWEL) ? 'z' : `z${HUSHED}`
    else if (c in VOWEL_SIGNS) out += VOWEL_SIGNS[c]
    else if (c === '\u0902' || c === '\u0901') out += next !== undefined && 'पफबभम'.includes(next) ? 'm' : 'n'
    else if (c >= '०' && c <= '९') out += String(c.charCodeAt(0) - 0x966)
    else if (c in SIGNS) out += SIGNS[c]
    else if (/[a-z0-9]/i.test(c)) out += c
  }
  out = out.replace(/ə$/, '')
  // Spoken Hindi drops the short "a" between two open parts: kamara is said kamra. Counted from the end of the word.
  for (let i = out.length - 2; i > 1; i--) {
    if (out[i] !== HUSHED) continue
    if (/[aeiouə][^aeiouə]{1,2}$/.test(out.slice(0, i)) && /^(?:[kgcjtdpb]h|chh|sh|[^aeiouə])[aeiouə]/.test(out.slice(i + 1))) out = out.slice(0, i) + out.slice(i + 1)
  }
  // English words in Hindi letters: file, site, tile.
  return out.replaceAll(HUSHED, 'a').replace(/aai(?=[^aeiou])/g, 'i')
}

/** No word is longer; what is, is a code or nonsense. */
const LONGEST = 40

/** The sound of one word. Two spellings of a word should give the same. */
export function soundKey(word: string): string {
  const low = word.slice(0, LONGEST).toLowerCase()
  const hindi = HINDI.test(low)
  let k = (hindi ? spelled(low) : low.normalize('NFD').replace(/[\u0300-\u036F]/g, '')).replace(/[^a-z0-9]/g, '')
  if (k === '' || /\d/.test(k)) return k
  k = k.replace(/[ts]ion/g, 'san').replace(/sch|sh/g, 's').replace(/ph/g, 'f').replace(/ck|q/g, 'k').replace(/x/g, 'ks').replace(/w/g, 'v').replace(/z/g, 'j')
    .replace(/c(?=[eiy])/g, 's').replace(/c(?!h)/g, 'k')
    .replace(/([^aeiou])\1/g, '$1')
    .replace(/([aeiou])h(?=[aeiou])/g, '$1')
    .replace(/aa+/g, 'a').replace(/ee+|ii+|ea/g, 'i').replace(/oo+|uu+|ou/g, 'u').replace(/a[uv](?![aeiou])/g, 'o')
    .replace(/iy(?=[aeiou])/g, 'i').replace(/a[iy]/g, 'e').replace(/y$/, 'i').replace(/ie/g, 'i').replace(/([aeiou])\1+/g, '$1')
  // The last vowel changes with the sentence (kamra, kamre) and English does not speak its last "e". Short words need theirs: kal is not kala.
  k = k.length > 4 ? k.replace(/[aeiou]$/, '') : k.length > 2 ? k.replace(/e$/, '') : k
  return (hindi ? FROM_HINDI : '') + k
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu
/** The two joiners inside Hindi spelling do not end a word, and a word is the same with or without them. */
export const wordsOf = (text: string): string[] => noJoiners(text.normalize('NFC')).toLowerCase().match(WORD) ?? []
/** "Fees" is "fee", "schools" is "school": the sound key alone needs longer words for that. */
export const oneOf = (w: string): string => (/^[a-z]{2,}[^s\W\d_]s$/.test(w) ? w.slice(0, -1) : w)
/** What is stored beside a note. */
export const soundOf = (text: string): string => wordsOf(text).map(soundKey).filter((k) => k !== '').join(' ')

const bare = (k: string): string => (k.startsWith(FROM_HINDI) ? k.slice(1) : k)
/** The key without vowels, each consonant one sign. */
const bones = (k: string): string => k.replace(/[aeiou]/g, '').replace(/([kgcjtdpbs])h/g, (_m, c: string) => c.toUpperCase())
/** Endings of the same word: many, of them, being done. */
const ENDINGS = /^(?:s|es|in|on|en|an|o|i|e|ion|ian|iyan|ing|ed|er|vala|vale|vali|val)$/

/** How sure it is that two keys are one word: 1 the same, 0 not. */
export function sameSound(a: string, b: string): number {
  const [x, y] = [bare(a), bare(b)]
  if (x === y) return 1
  if (x[0] !== y[0] || /\d/.test(x + y)) return 0
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (short.length >= 4 && long.startsWith(short) && ENDINGS.test(long.slice(short.length))) return 0.8
  if (a.startsWith(FROM_HINDI) !== b.startsWith(FROM_HINDI) && bones(x).length >= 4 && bones(x) === bones(y)) return 0.7
  return oneSlip(short, long) ? 0.6 : 0
}

/** One "a" or "h" more or less, or "a" for "u": how people differ in typing the same word. Other vowels make other words: letter, later. */
function oneSlip(short: string, long: string): boolean {
  if (short.length < 4 || long.length - short.length > 1) return false
  let i = 0
  while (i < short.length && short[i] === long[i]) i++
  if (short.length === long.length) return short.length >= 5 && (/^(?:au|ua)$/.test(short[i]! + long[i]!) || (/^(?:ae|ea)$/.test(short[i]! + long[i]!) && short[i + 1] === 'h')) && short.slice(i + 1) === long.slice(i + 1)
  return short.slice(i) === long.slice(i + 1) && (short.length >= 5 ? /[ah]/ : /a/).test(long[i]!)
}

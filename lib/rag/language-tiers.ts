/**
 * Language tiers (gap C8). What Forge promises per language, decided in code:
 *
 * - guaranteed: English, Hindi (Devanagari), Hinglish (mixed), romanised Hindi.
 *   Measured by the cross-language probe and gated per slice.
 * - next: Marathi, Gujarati, Tamil, Kannada, Telugu, Malayalam, Bengali.
 *   Answered only from passages in the question's own script. With none,
 *   Forge abstains and says why, instead of guessing across languages that
 *   no gate has measured (R01: e5 cross-language recall collapses in mixed
 *   pools; the tier is promoted only when its slice passes).
 * - best-effort: every other script (Urdu, Punjabi, Odia, Santali, ...):
 *   the same rule as "next", and the reply says support is limited.
 *
 * Script detection is by Unicode block and exact. Romanised Hindi is found
 * with a small lexicon (rag-core /v1/langid has the fuller one); a wrong
 * guess between English and romanised Hindi does not matter here, as both
 * are guaranteed.
 */

export type Tier = 'guaranteed' | 'next' | 'best-effort'

export type QueryLanguage =
  | 'en' | 'hi' | 'hinglish' | 'hi-Latn'
  | 'mr' | 'gu' | 'ta' | 'kn' | 'te' | 'ml' | 'bn'
  | 'pa' | 'or' | 'ur' | 'sat' | 'mni' | 'und'

const BLOCKS: Array<[number, number, string]> = [
  [0x0900, 0x097f, 'Deva'], [0x0980, 0x09ff, 'Beng'], [0x0a00, 0x0a7f, 'Guru'], [0x0a80, 0x0aff, 'Gujr'],
  [0x0b00, 0x0b7f, 'Orya'], [0x0b80, 0x0bff, 'Taml'], [0x0c00, 0x0c7f, 'Telu'], [0x0c80, 0x0cff, 'Knda'],
  [0x0d00, 0x0d7f, 'Mlym'], [0x0600, 0x06ff, 'Arab'], [0x0750, 0x077f, 'Arab'], [0x1c50, 0x1c7f, 'Olck'],
  [0xabc0, 0xabff, 'Mtei'],
]
const SCRIPT_LANG: Record<string, QueryLanguage> = {
  Beng: 'bn', Guru: 'pa', Gujr: 'gu', Orya: 'or', Taml: 'ta', Telu: 'te', Knda: 'kn', Mlym: 'ml',
  Arab: 'ur', Olck: 'sat', Mtei: 'mni',
}
const LANG_SCRIPT: Partial<Record<QueryLanguage, string>> = Object.fromEntries(
  Object.entries(SCRIPT_LANG).map(([s, l]) => [l, s]),
)
LANG_SCRIPT.mr = 'Deva'

export const LANGUAGE_NAMES: Record<QueryLanguage, string> = {
  en: 'English', hi: 'Hindi', hinglish: 'Hinglish', 'hi-Latn': 'Hindi (in Latin letters)', mr: 'Marathi',
  gu: 'Gujarati', ta: 'Tamil', kn: 'Kannada', te: 'Telugu', ml: 'Malayalam', bn: 'Bengali', pa: 'Punjabi',
  or: 'Odia', ur: 'Urdu', sat: 'Santali', mni: 'Manipuri', und: 'an unrecognised language',
}

const TIERS: Record<QueryLanguage, Tier> = {
  en: 'guaranteed', hi: 'guaranteed', hinglish: 'guaranteed', 'hi-Latn': 'guaranteed',
  mr: 'next', gu: 'next', ta: 'next', kn: 'next', te: 'next', ml: 'next', bn: 'next',
  pa: 'best-effort', or: 'best-effort', ur: 'best-effort', sat: 'best-effort', mni: 'best-effort', und: 'best-effort',
}

const MARATHI = new Set(['आहे', 'आहेत', 'नाही', 'काय', 'किती', 'कोणते', 'कोणती', 'साठी', 'मध्ये', 'आणि', 'असावे', 'पाहिजे'])
const ROMAN_HINDI = new Set([
  'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'par', 'pe', 'tak', 'aur', 'kya', 'kitna', 'kitni',
  'kitne', 'kaise', 'chahiye', 'liye', 'wala', 'wali', 'nahi', 'nahin', 'bhi', 'sabse', 'adhiktam', 'nyuntam',
  'bhukhand', 'varg', 'aawasiya', 'awasiya', 'bhawan', 'bhavan', 'sadak', 'unchai', 'manzil', 'niyam', 'kshetrafal',
])

/** Script of one character, or null for Latin/digits/punctuation. */
function scriptOf(ch: string): string | null {
  const cp = ch.codePointAt(0) ?? 0
  for (const [lo, hi, name] of BLOCKS) if (cp >= lo && cp <= hi) return name
  return null
}

/** Letters per script in a text ("Latn" for a-z). */
export function scriptCounts(text: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const ch of text.normalize('NFC')) {
    const s = /[A-Za-z]/.test(ch) ? 'Latn' : /\p{L}|\p{M}/u.test(ch) ? scriptOf(ch) ?? 'Zzzz' : null
    if (s) out[s] = (out[s] ?? 0) + 1
  }
  return out
}

export function queryLanguage(text: string): QueryLanguage {
  const counts = scriptCounts(text)
  const latin = counts.Latn ?? 0
  const deva = counts.Deva ?? 0
  const others = Object.entries(counts).filter(([s]) => s !== 'Latn' && s !== 'Deva')
  const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []
  if (others.length) {
    const [main] = others.sort((a, b) => b[1] - a[1])[0]!
    if (others.reduce((n, [, c]) => n + c, 0) >= deva + latin) return SCRIPT_LANG[main] ?? 'und'
  }
  if (deva && latin) return 'hinglish'
  if (deva) return words.some((w) => MARATHI.has(w)) ? 'mr' : 'hi'
  if (latin) {
    const hits = words.filter((w) => ROMAN_HINDI.has(w)).length
    return hits >= 2 || hits / Math.max(words.length, 1) >= 0.25 ? 'hi-Latn' : 'en'
  }
  return 'und'
}

export function tierOf(lang: QueryLanguage): Tier {
  return TIERS[lang]
}

export interface LanguageDecision {
  lang: QueryLanguage
  tier: Tier
  /** Set when Forge must not answer from these passages; the text to show. */
  abstain?: string
  /** Set for best-effort languages that are answered. */
  note?: string
}

/**
 * Whether passages can answer a question in this language. Guaranteed
 * languages always pass (cross-language retrieval is what the hybrid path
 * is measured on). Others need at least one passage in the question's script.
 */
export function languageDecision(query: string, passages: Array<{ text: string }>): LanguageDecision {
  const lang = queryLanguage(query)
  const tier = tierOf(lang)
  if (tier === 'guaranteed') return { lang, tier }
  const script = LANG_SCRIPT[lang]
  const name = LANGUAGE_NAMES[lang]
  const own = script ? passages.filter((p) => (scriptCounts(p.text)[script] ?? 0) >= 20) : []
  if (own.length === 0) {
    return {
      lang, tier,
      abstain: `No documents in ${name} were found for this question, and answers in ${name} are given only from documents in ${name}. Please ask in English or Hindi.`,
    }
  }
  return tier === 'best-effort'
    ? { lang, tier, note: `Support for ${name} is limited; please check the quoted passages.` }
    : { lang, tier }
}

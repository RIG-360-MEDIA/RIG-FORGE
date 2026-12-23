/**
 * The limits a person sets on how the work is done: "do not tell them the fee", "not more than 40 lakh", "ask me first".
 * Handing work over and shortening a talk keep the facts and lose exactly these. So they are copied word for word, by
 * this program, into every brief, every reminder and every check. A model may point at more of them, but only by an
 * exact quote, which is looked up here.
 */
import type { Query } from './db'
import { plainWords } from './quotes'

export const MAX_LIMITS = 20
const MAX_CHARS = 300
/** A longer message most likely holds a pasted text full of "must" and "shall": then only the clearest words count. */
const PASTED = 1500
/** Shorter ones are read by the word list alone; it misses little in them. */
export const ASK_FROM = 280

const edge = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${words})(?![\\p{L}\\p{M}\\p{N}])`, 'iu')
/** Clear in any text. */
const CLEAR = edge([
  'do not', 'don[’\']?t', 'never', 'must not', 'mustn[’\']?t', 'should not', 'shouldn[’\']?t', 'not to (?:be )?(?:told|shared?|sent|shown|tell|send|show|mention\\w*)', 'nobody', 'no one', 'between us', 'confidential', 'keep (?:it|this|that) (?:secret|private|quiet)',
  'ask me', 'check with me', 'tell me before', 'without (?:asking|telling|my)', 'कभी नहीं', 'मुझसे पूछ\\p{M}*\\p{L}*', 'गोपनीय', 'गुप्त',
].join('|'))
const MORE = edge([
  'only', 'just the', 'not more than', 'no more than', 'not less than', 'no less than', 'not over', 'at most', 'at least', 'up to', 'maximum', 'max', 'minimum', 'min', 'under', 'below', 'above', 'within',
  'before', 'by (?:mon|tues|wednes|thurs|fri|satur|sun)day', 'by (?:today|tonight|tomorrow|noon|evening|morning|the \\d+\\w*|\\d+\\w*)', 'until', 'till', 'deadline', 'budget', 'without', 'except', 'unless', 'instead of', 'rather than',
  'avoid', 'leave out', 'skip', 'ignore', 'must', 'have to', 'has to', 'make sure', 'be sure', 'always', 'keep', 'cannot', 'can[’\']?t', 'no', 'not',
  'मत', 'नहीं', 'ना', 'केवल', 'सिर्फ़?', 'बिना', 'पहले', 'तक', 'ज़रूर', 'जरूर', 'हमेशा', 'अधिकतम', 'कम से कम', 'से (?:ज़्यादा|ज्यादा|अधिक|कम)', 'छोड़\\p{M}*\\p{L}*',
  'mat', 'nahi', 'nahin', 'sirf', 'kewal', 'bina', 'pehle', 'tak', 'zaroor', 'zarur', 'jaroor', 'jarur', 'hamesha', 'kam se kam', 'se (?:zyada|jyada|kam)', 'pooch\\w*', 'puch\\w*',
].join('|'))
/** "No idea" and the like say nothing about the work. */
const EMPTY = /^(?:no|not|nahi|nahin|नहीं|ना)[\s,.!]*(?:problem|thanks|thank you|idea|worries|need|yet|sure|bad)?[.!।]*$/iu

/** A dot after a short title or "Rs." does not end a sentence. */
const SHORT_WORD = /(?:\b(?:rs|mr|mrs|ms|dr|no|nos|vs|approx|st|er|ar|smt|shri|sq|ft|dept|govt|ltd|pvt|e\.g|i\.e|etc)|\b\p{L})\.$/iu
export function sentences(text: string): string[] {
  const out: string[] = []
  for (const row of text.split(/\n+/)) {
    let open = ''
    for (const part of row.split(/(?<=[.!?।])\s+/)) {
      open = open ? `${open} ${part}` : part
      if (SHORT_WORD.test(open)) continue
      out.push(open)
      open = ''
    }
    if (open) out.push(open)
  }
  return out.map((s) => s.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, '').trim()).filter((s) => s !== '')
}

/** A very long sentence is cut at its commas, around the words that matter, and never retold. */
function short(sentence: string, words: RegExp): string {
  if (sentence.length <= MAX_CHARS) return sentence
  const at = sentence.search(words)
  const parts = [...sentence.matchAll(/[^,;:]+[,;:]?/g)].map((m) => ({ from: m.index, to: m.index + m[0].length }))
  let i = Math.max(0, parts.findIndex((p) => at < p.to))
  let from = parts[i]?.from ?? 0
  let to = parts[i]?.to ?? sentence.length
  while (i + 1 < parts.length && parts[i + 1]!.to - from <= MAX_CHARS) to = parts[++i]!.to
  if (to - from > MAX_CHARS) { from = Math.max(0, at - 100); to = from + MAX_CHARS }
  return sentence.slice(from, to).trim().replace(/[,;:]$/, '')
}

/** What the word list finds. Rather one too many than one lost: a needless line costs a few words, a lost one a secret. */
export function limitsIn(text: string): string[] {
  const words = text.length > PASTED ? CLEAR : new RegExp(`${CLEAR.source}|${MORE.source}`, 'iu')
  return tidy(sentences(text).filter((s) => words.test(s) && !EMPTY.test(s) && (!s.endsWith('?') || CLEAR.test(s))).map((s) => short(s, text.length > PASTED ? CLEAR : words)))
}

/** No limit twice, and none that is only a part of another. */
export function tidy(limits: readonly string[]): string[] {
  const all = [...new Set(limits.map((l) => l.trim()).filter((l) => l !== ''))]
  const plain = all.map(plainWords)
  return all.filter((_, i) => !plain.some((p, j) => i !== j && (p.length > plain[i]!.length || (p === plain[i] && j < i)) && p.includes(plain[i]!)))
}

export const LIMIT_RULES = `You read a message from a person to someone who works for them. Find every limit or wish about how the work must be done: what not to do, whom not to tell, what to ask first, amounts, sizes and dates that must be kept, words or forms to use or avoid.
Copy each one exactly, word for word, in the language it is in. One per line, starting with "- ". Do not explain, translate or shorten. Leave out what is only a fact, or comes from a text the person pasted. If there is none, write: none.`

/** Only what truly stands in the message is kept. */
export function quotedLimits(answer: string, text: string): string[] {
  const page = plainWords(text)
  return tidy(answer.split('\n').map((l) => /^\s*(?:[-*•]|\d{1,2}[.)])\s+(.*)$/.exec(l)?.[1]?.trim().replace(/^["“'‘]+|["”'’]+$/g, '') ?? '')
    .filter((l) => l.length <= MAX_CHARS && plainWords(l).split(' ').length >= 2 && page.includes(plainWords(l)))).slice(0, MAX_LIMITS)
}

/** Newer ones are added at the end. When there are too many, the oldest go: the first message itself always stays in the talk. */
export const withMore = (have: readonly string[], more: readonly string[]): string[] => tidy([...have, ...more]).slice(-MAX_LIMITS)

/** What the person set as limits in this job, for its helpers, its checks and the page. */
export const limitsOf = (q: Query, orgId: string, rootId: string): Promise<Array<{ id: string; quote: string }>> =>
  q(`SELECT "id","quote" FROM "CoworkerLimit" WHERE "organizationId" = $1 AND "jobId" = $2 AND "goneAt" IS NULL ORDER BY "createdAt","id"`, orgId, rootId)

/**
 * How a forgotten thing is known again without keeping its words. A note leaves keyed sums of its names, numbers and
 * words; a text is cut into sentences, and a sentence that carries enough of them is taken out.
 */
import { createHmac } from 'node:crypto'

import { subjectOf } from './memory-pick'
import { soundKey, wordsOf } from './memory-sound'
import { meaningOf } from './memory-words'

export const GONE = '[forgotten]'
const GONE_MAIL = 'forgotten@example.invalid'
export const GONE_ADDRESS = 'https://example.invalid/forgotten'

/** A keyed sum of one mark. The key never leaves the server; without it the sums say nothing. */
export type Sum = (mark: string) => string
export const summer = (secret: string): Sum => {
  const known = new Map<string, string>()
  return (mark) => {
    const had = known.get(mark)
    if (had) return had
    const s = createHmac('sha256', secret).update(mark).digest('base64url').slice(0, 27)
    if (known.size > 100_000) known.clear()
    known.set(mark, s)
    return s
  }
}

export interface Trace { values: ReadonlySet<string>; rare: ReadonlySet<string>; words: ReadonlySet<string>; need: number; /** The job was given the note, or it was said there. */ linked: boolean }

export const wordMark = (w: string): string => `w:${soundKey(w).replace('~', '')}`
const MAIL = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,4}/g
const NUMBER = /\+?[\d०-९](?:[\d०-९]|[ ,.\-/](?=[\d०-९])){2,24}/g
const digits = (s: string): string => s.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966)).replace(/\D/g, '')

/** Numbers and addresses, made plain: however a phone number is spaced, it is the same one. */
export function plainValues(text: string): string[] {
  const mails = (text.match(MAIL) ?? []).map((m) => `e:${m.toLowerCase()}`)
  const numbers = (text.replace(MAIL, ' ').match(NUMBER) ?? []).map(digits).filter((n) => n.length >= 4 && !/^(?:19|20)\d\d$/.test(n)).map((n) => `n:${n.length > 10 ? n.slice(-10) : n}`)
  return [...new Set([...mails, ...numbers])]
}

/** Names: written with a big letter in the middle of a sentence. The firm's own names are taken out by the caller. */
export const namesIn = (text: string): string[] => [...text.matchAll(/(?<=[\p{L}\p{N},:;)] )\p{Lu}[\p{L}\p{N}-]{2,}|(?<![\p{L}\p{N}])(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9][A-Z0-9-]{3,}(?![\p{L}\p{N}])/gu)].map((m) => m[0])
export const contentMarks = (text: string): string[] => [...new Set(subjectOf(text).map(wordMark))].filter((m) => m.length > 3)
export const subjectMark = (topic: string): string => `s:${contentMarks(topic).sort().join(' ') || wordsOf(topic).join(' ')}`

/** What one note leaves behind, before it is summed. `known`: names and words that belong to everybody here. */
export function marksOf(topic: string, texts: readonly string[], known: ReadonlySet<string>): { subject: string; values: string[]; words: string[]; need: number } {
  const text = [topic, ...texts].join('\n')
  // Long numbers are values already: as words too, one phone number would count for two.
  const say = (t: string): string[] => contentMarks(t).filter((m) => !known.has(m) && !/\d{4}/.test(m))
  const words = say(text)
  // Counted for the newest text: older versions must not make it harder to know the thing again.
  const own = say(`${topic}\n${texts[0] ?? ''}`).length
  return { subject: subjectMark(topic), values: [...new Set([...plainValues(text), ...texts.flatMap(namesIn).map(wordMark).filter((m) => m.length > 4 && !known.has(m))])], words, need: Math.max(2, Math.ceil(own * 0.6)) }
}

function isTrace(sentence: string, traces: readonly Trace[], sum: Sum): boolean {
  const values = plainValues(sentence).map(sum)
  const words = [...new Set(wordsOf(sentence).map(wordMark))].map(sum)
  return traces.some((t) => values.some((v) => t.values.has(v)) || words.some((w) => t.values.has(w) || (t.linked && t.rare.has(w))) || words.filter((w) => t.words.has(w)).length >= t.need)
}

/** Sentences, lines, and very long ones without a stop at their commas. Every second piece is what stood between. */
const pieces = (text: string): string[] => text.split(/(\n+|(?<=[.!?।;])\s+)/).flatMap((p) => (p.length > 400 ? p.split(/((?<=,)\s+|\s+(?=(?:and|aur|और)\s))/) : [p]))

/** The same text with `[forgotten]` in place of every sentence that carries the trace. */
export function wipeText(text: string, traces: readonly Trace[], sum: Sum): string {
  if (text === '' || traces.length === 0 || !isTrace(text, traces, sum)) return text
  const bare = text.trim()
  if (!/\s/.test(bare)) return bare.includes('://') ? GONE_ADDRESS : /^[^@]+@[^@]+$/.test(bare) ? GONE_MAIL : GONE
  const all = pieces(text)
  const gone = all.map((p) => /\S/.test(p) && isTrace(p, traces, sum))
  // Said in two breaths: "I have an allergy. It is Zorvex." Over more than two, a long text only shares some words.
  if (!gone.includes(true)) for (let i = 0; i + 2 < all.length; i += 2) if (isTrace(`${all[i]} ${all[i + 2]}`, traces, sum)) { gone[i] = true; gone[i + 2] = true }
  return all.map((p, i) => (gone[i] && /\S/.test(p) ? GONE : p)).join('').replace(/(?:\[forgotten\]\s*){2,}/g, (m) => GONE + (/\s*$/.exec(m)?.[0] ?? ''))
}

/**
 * What kind of form it stands in. `asked`: what a tool was asked with; the database lets words be taken out of it and
 * nothing else. `stored`: a form whose shape is read again. `loose`: only shown, so names of fields and numbers go too.
 */
export type Form = 'asked' | 'stored' | 'loose'
export function wipeAny(value: unknown, traces: readonly Trace[], sum: Sum, form: Form): unknown {
  if (typeof value === 'string') {
    const inner = formIn(value)
    // A model stores what it asks a tool with as text that holds a form. Half of it taken out would break the form.
    if (inner !== null && (form !== 'asked' || JSON.stringify(inner) === value)) { const wiped = wipeAny(inner, traces, sum, form); return same(inner, wiped) ? value : JSON.stringify(wiped) }
    return wipeText(value, traces, sum)
  }
  if (typeof value === 'number') return form === 'loose' && plainValues(String(value)).some((v) => traces.some((t) => t.values.has(sum(v)))) ? null : value
  if (Array.isArray(value)) return value.map((v) => wipeAny(v, traces, sum, form))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [form === 'loose' ? wipeText(k, traces, sum) : k, wipeAny(v, traces, sum, form)]))
  return value
}
function formIn(text: string): object | null {
  if (!/^\s*[{[]/.test(text)) return null
  try { const v: unknown = JSON.parse(text); return typeof v === 'object' ? v : null } catch { return null /* an ordinary text that starts with a bracket */ }
}
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Written with a big letter, wherever it stands. A name, if it is also a rare word. */
export const capitals = (text: string): string[] => text.match(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}-]{2,}/gu) ?? []

const ORDINARY = new Set(wordsOf(`
  wants wanted likes liked prefers prefer uses used using should never always cannot take takes took keep keeps called call calls work works working job jobs project projects time times day days week weeks hour hours minute
  sign signs signed left right side page pages text texts word words line lines table list lists order orders logo cover print prints copy copies number numbers sheet sheets note notes thing things place places people person
  first second last next before after between above below under inside outside large small short long high good better best right wrong open close start end more less every other same different part parts plan plans point points
  answer answers question questions reason reasons change changes check checks clean help idea information detail details type kind size sizes style format title head body name names full half single double final draft drafts
  pasand achha bahut zyada kam bada chota lamba kaam kaamon hamesha kabhi pehle baad jaldi der samay din hafte tarah baat cheez jagah taraf upar neeche andar bahar poora aadha sirf bilkul zaroor
  पसंद बहुत ज़्यादा ज्यादा कम बड़ा छोटा लंबा काम हमेशा कभी पहले बाद जल्दी देर समय दिन तरह बात चीज़ जगह तरफ ऊपर नीचे अंदर बाहर पूरा आधा सिर्फ बिल्कुल ज़रूर`).map(wordMark))
/** A word everybody uses is no sign of anything by itself. */
export const isCommon = (word: string): boolean => ORDINARY.has(wordMark(word)) || meaningOf(word) !== null

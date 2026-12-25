/**
 * "Do the same for project B": which words of a request belong to that one time? Names, projects, dates, amounts, numbers,
 * addresses. Found by code; the person sees all of them and says for each what it is now. What code cannot see, such as a
 * name in Hindi, the person can mark.
 */
import { typedAddresses } from './coverage'
import { readDays } from './say-when'

export type ValueKind = 'project' | 'person' | 'name' | 'date' | 'amount' | 'number' | 'address' | 'words' | 'blank'
export interface Value { kind: ValueKind; was: string }

const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A whole word, also in Hindi letters. */
export const wholeWord = (w: string): string => `(?<![\\p{L}\\p{M}\\p{N}])${escape(w)}(?![\\p{L}\\p{M}\\p{N}])`
const has = (text: string, w: string): boolean => new RegExp(wholeWord(w), 'iu').test(text)

const AMOUNT = /(?:₹|\brs\.?|\binr)\s?\d[\d,.]*(?:\s?(?:lakhs?|crores?|cr|k))?|\b\d[\d,.]*\s?(?:lakhs?|crores?|rupees|%|sq\.? ?(?:ft|m|yd)|sqft|sqm|acres?|hectares?)(?![\p{L}])/giu
/** Q-184, A/7, 2026-27/45: letters or signs with figures. */
const REFERENCE = /(?<![\p{L}\p{N}])(?=[\p{L}\p{N}/-]*\d)(?=[\p{L}\p{N}/-]*[\p{L}/-])[\p{L}\p{N}]+(?:[/-][\p{L}\p{N}]+)+(?![\p{L}\p{N}])|\b[A-Z]{1,5}\d{2,}\b/gu
const NUMBER = /(?<![\p{L}\p{N}.,])\+?\d[\d, ]{1,16}\d(?:\.\d+)?(?![\p{L}\p{N}])/gu
const QUOTED = /"([^"\n]{2,80})"|“([^”\n]{2,80})”/gu
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
/** Words with a capital that are no names. */
const NO_NAME = new Set(('i the a an and or but for from with about at on in to of by please write make check find send draft compare read look list prepare tell give take keep use do then after before when if also dear every first last next new all it this that these those we you he she they my our your his her their what which who where how is are was '
  + 'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december word excel powerpoint pdf google drive gmail forge english hindi india indian rs inr mr mrs ms dr m/s client site project tender report letter mail email').split(' '))
const CAPITAL = /(?<![\p{L}\p{N}])\p{Lu}[\p{Ll}\p{M}]+(?:(?: & | |-)\p{Lu}[\p{Ll}\p{M}]+)*/gu

function names(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(CAPITAL)) {
    // "Write Meera Shah": the first word of a sentence has a capital too.
    const words = m[0].split(' ')
    const starts = m.index === 0 || /[.!?:\n]\s*$/.test(text.slice(0, m.index))
    while (words.length > 0 && NO_NAME.has(words[0]!.toLowerCase())) words.shift()
    while (words.length > 0 && NO_NAME.has(words.at(-1)!.toLowerCase())) words.pop()
    if (words.length === 0 || (words.length === 1 && starts && words[0] === m[0])) continue
    out.push(words.join(' '))
  }
  return out
}

/** `known`: names of the firm's projects and people. The longest reading of a place counts once. */
export function valuesIn(text: string, said: Date, known: { projects: readonly string[]; people: readonly string[] }): Value[] {
  const plain = text.normalize('NFC')
  const found: Value[] = [
    ...[...typedAddresses(plain), ...(plain.match(EMAIL) ?? [])].map((was): Value => ({ kind: 'address', was })),
    ...[...plain.matchAll(QUOTED)].map((m): Value => ({ kind: 'words', was: (m[1] ?? m[2])!.trim() })),
    ...known.projects.filter((p) => p.trim().length > 2 && has(plain, p.trim())).map((p): Value => ({ kind: 'project', was: p.trim() })),
    ...known.people.filter((p) => p.trim().length > 2 && has(plain, p.trim())).map((p): Value => ({ kind: 'person', was: p.trim() })),
    // "Tomorrow" and "Friday" mean the right day again by themselves.
    ...readDays(plain, said).filter((d) => /\d/.test(d.words)).map((d): Value => ({ kind: 'date', was: d.words })),
    ...(plain.match(AMOUNT) ?? []).map((was): Value => ({ kind: 'amount', was: was.trim() })),
    ...(plain.match(REFERENCE) ?? []).map((was): Value => ({ kind: 'number', was })),
    ...names(plain).map((was): Value => ({ kind: 'name', was })),
    ...(plain.match(NUMBER) ?? []).map((was): Value => ({ kind: 'number', was: was.trim() })),
  ]
  const once: Array<Value & { at: number }> = []
  let rest = plain.toLowerCase()
  // Longest first, so that "Lake House Phase 2" is not cut into "Lake House".
  for (const v of [...found].sort((a, b) => b.was.length - a.was.length)) {
    const at = rest.indexOf(v.was.toLowerCase())
    if (at < 0 || once.some((o) => o.was.toLowerCase() === v.was.toLowerCase())) continue
    once.push({ kind: v.kind, was: plain.slice(at, at + v.was.length), at })
    rest = rest.split(v.was.toLowerCase()).join('\u0000'.repeat(v.was.length))
  }
  return once.sort((a, b) => a.at - b.at).map(({ kind, was }) => ({ kind, was }))
}

/** All in one pass, so that a new value is never changed again. */
export function putIn(text: string, values: ReadonlyArray<{ was: string; now: string }>): string {
  const list = [...values].filter((v) => v.was !== '').sort((a, b) => b.was.length - a.was.length)
  if (list.length === 0) return text
  const to = new Map(list.map((v) => [v.was.toLowerCase(), v.now]))
  return text.normalize('NFC').replace(new RegExp(list.map((v) => (/^[\p{L}\p{N}]/u.test(v.was) ? wholeWord(v.was) : escape(v.was))).join('|'), 'giu'), (m) => to.get(m.toLowerCase()) ?? m)
}

/** Old values, and longer words of old names, that still stand in the text though they were changed. */
export function leftOver(text: string, values: ReadonlyArray<{ kind: ValueKind; was: string; now: string }>): string[] {
  const fresh = values.map((v) => v.now.toLowerCase()).join('\n')
  const old = values.filter((v) => v.was !== '' && v.was.toLowerCase() !== v.now.toLowerCase())
    .flatMap((v) => [v.was, ...(['person', 'name', 'project'].includes(v.kind) ? v.was.split(/[\s.&-]+/).filter((w) => [...w].length >= 4 && !NO_NAME.has(w.toLowerCase())) : [])])
  return [...new Set(old)].filter((w) => has(text, w) && !has(fresh, w))
}

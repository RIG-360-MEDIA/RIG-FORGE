/**
 * Two small guards before a note is stored. A second note beside one that says the same thing under another name ("steel
 * rate", "TMT rate") is not saved: the exact old one is named and replaced (OC26). And the part that every job reads has
 * a fixed size: when it is full, the number of letters to free is told, never a silent loss (HE4, OB6).
 */
import type { Query } from './db'
import { subjectOf } from './memory-pick'
import { sameSound, soundKey } from './memory-sound'
import { meaningOf } from './memory-words'

/** One small page about the person, given to every job and always first. */
export const CARD = 'About this person'
export const CARD_CHARS = 1400
/** Notes the person pinned, all together. */
export const PINS = 8
export const PIN_CHARS = 1200

/** The firm's rules for every job, all together. */
export const FIRM_CHARS = 600
export const ruleLine = (n: { topic: string; text: string }): string => `- ${`${n.topic}: ${n.text}`.replace(/\s+/g, ' ')}`

export interface NearNote { id: string; topic: string; text: string }

const sameWord = (a: string, b: string): boolean => a === b || sameSound(soundKey(a), soundKey(b)) >= 0.8 || (meaningOf(a) !== null && meaningOf(a) === meaningOf(b))
export const shared = (a: readonly string[], b: readonly string[]): number => a.filter((x) => b.some((y) => sameWord(x, y))).length

/** Notes that are about the same thing under another name. */
export function nearNotes(topic: string, text: string, notes: readonly NearNote[]): NearNote[] {
  const [name, said] = [subjectOf(topic), subjectOf(text)]
  return notes.filter((n) => {
    const [other, says] = [subjectOf(n.topic), subjectOf(n.text)]
    const [few, many] = name.length <= other.length ? [name, other] : [other, name]
    if (few.length > 0 && shared(few, many) === few.length && many.length - few.length <= 1) return true
    const [less, more] = said.length <= says.length ? [said, says] : [says, said]
    return less.length >= 3 && shared(less, more) >= Math.ceil(less.length * 0.8)
  }).slice(0, 3)
}

const numbers = (s: string): string => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).sort().join(' ')
/** The same thing in nearly the same words, with the same numbers. */
export function sameFact(a: string, b: string): boolean {
  if (numbers(a) !== numbers(b)) return false
  const [x, y] = [subjectOf(a), subjectOf(b)]
  const [less, more] = x.length <= y.length ? [x, y] : [y, x]
  return less.length > 0 && shared(less, more) >= Math.ceil(less.length * 0.8) && more.length - less.length <= 2
}
export const shareWord = (a: string, b: string): boolean => shared(subjectOf(a), subjectOf(b)) > 0

/** The same for the firm's rules: how many letters are too many. */
export async function overFirm(q: Query, orgId: string, except: readonly string[], note: { topic: string; text: string }): Promise<number> {
  const rows = await q<{ topic: string; text: string }>(`SELECT "topic","text" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "scope" = 'firm' AND "kind" = 'fact' AND "status" = 'kept' AND "always" AND NOT "id" = ANY($2::text[])`, orgId, [...except])
  return Math.max(0, [...rows, note].reduce((s, r) => s + ruleLine(r).length + 1, 0) - FIRM_CHARS)
}

/** How many letters must go before this fits in what every job reads. 0: it fits. */
export async function overPins(q: Query, orgId: string, userId: string, except: readonly string[], letters: number): Promise<number> {
  const rows = await q<{ n: number }>(
    `SELECT length("topic") + length("text") AS n FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND "scope" = 'me' AND "kind" = 'fact' AND "status" = 'kept' AND "always" AND lower("topic") <> lower($3) AND NOT "id" = ANY($4::text[])`,
    orgId, userId, CARD, [...except])
  const all = rows.reduce((s, r) => s + Number(r.n), 0) + letters
  // Too many of them, however short: the smallest one must go.
  if (rows.length + 1 > PINS) return Math.max(all - PIN_CHARS, Math.min(...rows.map((r) => Number(r.n))))
  return Math.max(0, all - PIN_CHARS)
}

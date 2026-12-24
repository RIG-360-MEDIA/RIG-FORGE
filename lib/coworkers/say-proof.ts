/** Is this date really what was said or written? The model names a day and the words it comes from; code checks both. */
import { plainText, readDays, readTime } from './say-when'

export interface Source { text: string; at: Date; /** Said by the person: "Friday" counts from that moment. In a paper only a full date counts. */ spoken: boolean }
export interface Claim { on: string; time: string | null; quote: string }
export type ProofFault = 'words-not-found' | 'no-day-in-the-words' | 'another-day' | 'another-time'
const USUAL_TIME = '09:00'

const flat = (t: string): string => plainText(t).replace(/["“”]/g, '').replace(/\s+/g, ' ').trim()
export const stands = (words: string, text: string): boolean => flat(words).length >= 2 && flat(text).includes(flat(words))

export function proveDate(c: Claim, sources: readonly Source[]): { ok: true; time: string; timeSaid: boolean } | { ok: false; why: ProofFault } {
  const from = sources.filter((s) => flat(c.quote).length >= 4 && stands(c.quote, s.text))
  if (from.length === 0) return { ok: false, why: 'words-not-found' }
  const read = from.flatMap((s) => readDays(c.quote, s.at).filter((d) => s.spoken || /\d/.test(d.words)))
  if (read.length === 0) return { ok: false, why: 'no-day-in-the-words' }
  if (!read.some((d) => d.days.includes(c.on))) return { ok: false, why: 'another-day' }
  const time = readTime(c.quote)
  if (!time) return { ok: true, time: USUAL_TIME, timeSaid: false }
  if (c.time !== null && !time.times.includes(c.time)) return { ok: false, why: 'another-time' }
  // Not said whether morning or evening: the earlier one, so that it never rings too late.
  return { ok: true, time: c.time ?? time.times[0]!, timeSaid: true }
}

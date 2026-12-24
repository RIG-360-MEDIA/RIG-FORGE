/**
 * Settings of a repeating job that a coworker makes: how far it may go, until when, its quiet hours. It may set them only
 * from what the person said. The coworker names the person's words, and code looks whether they stand there and say this.
 */
import { z } from 'zod'

import type { OwnWords } from './own-words'
import { stands } from './say-proof'
import { plainText, readDays, readLength } from './say-when'
import { NO_EXTRAS, type Extras } from './standing-set'
import { indiaDate } from './when'

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const settingsArgs = z.strictObject({
  only: z.enum(['look', 'watch', 'prepare']).nullable().optional().describe('look: reads and puts cards. watch: reads and reports. prepare: makes drafts, sends and changes nothing'),
  onlyIf: z.enum(['new-file', 'proposal-reply', 'question', 'event', 'drive-file']).nullable().optional().describe('Runs only when this came in since the last time. new-file: in a project of Forge. event: made, moved or cancelled in their Google calendar. drive-file: new in Google Drive'),
  folder: z.string().trim().min(1).max(200).nullable().optional().describe('For drive-file: only this folder, by its name'),
  folderId: z.string().regex(/^[\w-]{1,200}$/).nullable().optional().describe('The id of this folder. Leave it out the first time: you are told the ids and owners'),
  outsideToo: z.boolean().nullable().optional().describe('For event: also when somebody outside the firm invites. Only if the person says so'),
  lastDay: z.iso.date().nullable().optional().describe('No run after this day'),
  quiet: z.strictObject({ from: clock, to: clock }).refine((h) => h.from !== h.to, 'the hours are the same').nullable().optional().describe('Hours in which it does not run, Indian time'),
  times: z.int().min(1).max(999).nullable().optional().describe('So many runs, then it ends'),
  mostRupees: z.number().min(1).max(100_000).nullable().optional().describe('One run costs at most so much'),
  mostMinutes: z.int().min(1).max(600).nullable().optional().describe('One run works at most so long'),
  until: z.string().trim().min(3).max(500).nullable().optional().describe('What is reached when it can end'),
  said: z.array(z.string().trim().min(4).max(300)).min(1).max(6).describe('The person’s own words that ask for these settings, copied exactly'),
})
export type SaidSettings = z.infer<typeof settingsArgs>

export const extrasFrom = (s: SaidSettings | null | undefined): Extras =>
  (s ? { mode: s.only ?? null, onlyIf: s.onlyIf ?? null, endsOn: s.lastDay ?? null, quiet: s.quiet ?? null, times: s.times ?? null, doneWhen: s.until ?? null, mostRupees: s.mostRupees ?? null, mostMinutes: s.mostMinutes ?? null, folder: s.folder ?? null, folderId: s.folderId ?? null, outsideToo: s.outsideToo ?? null } : NO_EXTRAS)

/** "9 pm", "21:00" and "रात 9 बजे" all name the hour of 21:00. */
export function namesHour(text: string, time: string): boolean {
  const h = Number(time.slice(0, 2))
  return [...plainText(text).matchAll(/\d+/g)].some((m) => Number(m[0]) === h || Number(m[0]) === (h % 12 || 12))
}

/** "20 minutes", "₹1,500"; with `per` 60 also "2 hours". */
function holdsNumber(text: string, n: number, per: number): boolean {
  const found = [...plainText(text).replace(/(?<=\d),(?=\d)/g, '').matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))
  return found.some((x) => x === n || (per > 1 && x * per === n && HOURS.test(plainText(text))))
}
const HOURS = /hour|ghant|घंट/u

const OUTSIDE = /(?<![\p{L}\p{M}])(?:outside|external|outsiders?|bahar|बाहर)(?![\p{L}\p{M}])/u
const NOT_THOSE = /(?<![\p{L}\p{M}])(?:not?|never|without|except|ignore|don.?t|nahi|nahin|mat|bina|नहीं|मत|बिना)(?![\p{L}\p{M}])/u

/** What is wrong, in words for the coworker; null when the person said all of it. */
export function notSaid(own: readonly OwnWords[], s: SaidSettings | null | undefined): string | null {
  if (!s) return null
  const from = s.said.map((words) => ({ words, in: own.filter((o) => stands(words, o.text)) }))
  const lost = from.find((f) => f.in.length === 0)
  if (lost) return `the-person-did-not-write: "${lost.words.slice(0, 120)}". Leave the settings out, or ask the person`
  const all = from.flatMap((f) => f.in.map((o) => ({ words: f.words, at: o.at })))
  if (s.lastDay) {
    const days = all.flatMap((a) => { const n = readLength(a.words)?.days; return [...readDays(a.words, a.at).flatMap((d) => d.days), ...(n ? [indiaDate(a.at.getTime() + (n - 1) * 86_400_000)] : [])] })
    if (!days.includes(s.lastDay)) return `the-last-day-is-not-in-their-words: ${days.length > 0 ? `they say ${[...new Set(days)].join(' or ')}` : 'no day stands there'}. Ask the person for the day`
  }
  if (s.times && !all.some((a) => readLength(a.words)?.times === s.times)) return 'the-number-of-runs-is-not-in-their-words: leave it out, or ask the person'
  if (s.mostMinutes && !all.some((a) => holdsNumber(a.words, s.mostMinutes!, 60))) return 'the-minutes-are-not-in-their-words: leave them out, or ask the person'
  if (s.mostRupees && !all.some((a) => holdsNumber(a.words, s.mostRupees!, 1))) return 'the-rupees-are-not-in-their-words: leave them out, or ask the person'
  if (s.folder && (s.onlyIf ?? 'drive-file') !== 'drive-file') return 'a-folder-is-only-for-drive-file: leave it out'
  if (s.folder && !all.some((a) => plainText(a.words).includes(plainText(s.folder!)))) return 'the-folder-is-not-in-their-words: leave it out, or ask the person'
  if (s.outsideToo && s.onlyIf !== 'event') return 'outsideToo-is-only-for-event: leave it out, or give onlyIf event with it'
  if (s.outsideToo && !all.some((a) => OUTSIDE.test(plainText(a.words)) && !NOT_THOSE.test(plainText(a.words)))) return 'they-did-not-ask-for-invitations-from-outside: leave it out, or ask the person'
  if (s.quiet && ![s.quiet.from, s.quiet.to].every((t) => all.some((a) => namesHour(a.words, t)))) return 'the-quiet-hours-are-not-in-their-words: ask the person from when to when'
  return null
}

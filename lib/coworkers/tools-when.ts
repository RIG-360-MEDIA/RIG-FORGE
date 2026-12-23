/**
 * "Tomorrow", "next Monday 11", "kal shaam 5 baje" into one date. A small model counts days badly, so it hands the words over.
 * They count from the moment they were written: "tomorrow" in a message of yesterday is today.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { whenInWords, whenSaid } from './day-words'
import { all, maybe, T, YES } from './gives'
import type { GoogleDoor } from './google'
import { ownWords } from './own-words'
import { done } from './tools-google-kit'
import { defineAction, type ActionDef } from './tools'
import { atIn, dayInWords, goodZone, INDIA, isoIn } from './zones'

const NO_DAY = {
  'no-day-found': 'No day was found in these words.', 'which-day': 'These words name a week or a month, but no day.',
  'two-days': 'These words name more than one day.', 'no-such-day': 'There is no such day or time.',
} as const

const PASSED = 'that has already passed'
const flat = (s: string): string => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
/** When the person wrote these words. If they stand nowhere (the coworker put them another way), their last message counts. */
async function saidAt(db: CoworkerDb, job: { orgId: string; jobId: string }, words: string): Promise<number | null> {
  const own = await ownWords(db, job)
  return (own.filter((w) => flat(w.text).includes(flat(words))).at(-1) ?? own.at(-1))?.at.getTime() ?? null
}

export const calendarWhen = (g: GoogleDoor, db: CoworkerDb, now: () => number = Date.now): ActionDef<never> => defineAction({
  returns: all({ day: maybe(T), start: maybe(T), end: maybe(T), sure: YES, mayMean: maybe(T), notes: z.array(T) }),
  risk: 'R', describe: 'Turn words for a day into a date, such as "tomorrow", "next Monday 11" or "kal shaam 5 baje". Always use this, never count days yourself. When `sure` is false, ask the person which day or time they mean.',
  args: z.strictObject({
    words: z.string().trim().min(1).max(200).describe('Exactly as they were written'),
    minutes: z.number().int().min(5).max(1440).nullable().describe('How long it lasts, if you know it. Then you get the end too'),
    written: z.iso.datetime({ offset: true }).nullable().describe('For words from an email: the date of that email. For the person’s own words: null'),
  }),
  summary: (a) => `Look up which day "${a.words.slice(0, 80)}" is`,
  run: async (a, c) => {
    const zone = goodZone(await g.calendar.zone(c).catch(() => INDIA))
    const w = whenSaid(a.words, a.written ? Date.parse(a.written) : (await saidAt(db, c, a.words)) ?? now(), zone)
    if (!w.ok) return done({ day: null, start: null, end: null, sure: false, mayMean: null, notes: [NO_DAY[w.why]] })
    const start = w.time === null ? null : atIn(w.date, w.time, zone)
    const over = (start ?? atIn(w.date, '23:59', zone)) < now()
    return done({
      day: whenInWords(w), start: start === null ? null : isoIn(start, zone), end: start === null || a.minutes === null ? null : isoIn(start + a.minutes * 60_000, zone),
      sure: w.sure && !over, mayMean: w.other && dayInWords(w.other),
      notes: [...w.notes, ...(over && !w.notes.includes(PASSED) ? [PASSED] : []), ...(w.time === null ? ['No time was named.'] : []), ...(zone === INDIA ? [] : [`In the time zone ${zone}.`])],
    })
  },
}) as ActionDef<never>

/**
 * Waiting for emails: tell the person when somebody answers, or start a job when an email from a listed sender comes. What
 * may be waited for is taken from the person's own words, never from an email or a page.
 */
import { z } from 'zod'

import { knownOf } from './before-mail'
import type { CoworkerDb } from './db'
import { all, list, maybe, T, YES } from './gives'
import type { GoogleDoor } from './google'
import { appeared } from './look-back'
import { cleanFrom, type MailStarts } from './mail-starts'
import { nameFits } from './mail-who'
import { ownWords } from './own-words'
import { awaited, restsBecause, stopWaiting, waitForReply, type Awaited } from './reply-watch'
import type { BriefPart, PartFound } from './tools-day'
import { done, line, outside } from './tools-google-kit'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'
import { whyNot } from './why-not'
import { dayInWords, INDIA, inZone } from './zones'

export interface WatchConfig { google: GoogleDoor; db: CoworkerDb; starts: MailStarts; now?: () => number }

const day = (d: Date): string => dayInWords(inZone(d.getTime(), INDIA).date)
/** One line of the list. What they wrote is given word for word, and "seems" is said by us. */
export function answerLine(a: Awaited): Record<string, string | null> {
  const state = a.state === 'came' ? 'answered' : a.late ? 'no clear answer in time' : a.state === 'over' ? 'no answer, no longer waiting' : 'still waiting'
  const seems = a.hint === null ? null : a.hint === 'approved' ? 'It reads like a yes. Check the sentence.' : a.hint === 'declined' ? 'It reads like a no. Check the sentence.' : 'Not clear if it is a yes.'
  return { id: a.id, who: a.name, about: a.about, state, until: a.until && day(a.until), sentence: a.sentence, seems, doubt: a.doubt && 'An email in this name came that Google could not confirm. It does not count.' }
}

export function mailWatchTools(o: WatchConfig): ToolDef[] {
  const now = o.now ?? Date.now
  const said = async (c: Pick<ToolContext, 'orgId' | 'jobId'>): Promise<string[]> => (await ownWords(o.db, c)).map((w) => w.text)
  const mine = (c: { orgId: string; userId: string }): Promise<Awaited[]> => o.db.tx((q) => awaited(q, c, new Date(now())))
  /** The sender must stand in the person's own words: an email or a page can never add one. */
  const named = async (c: Pick<ToolContext, 'orgId' | 'jobId'>, from: string): Promise<string | null> => {
    const clean = cleanFrom(from)
    if (!clean.ok) return clean.why
    const part = clean.from.replace(/^@/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // "rr@build.example" names one person, not everybody at build.example.
    const there = new RegExp(`(?<![\\w.+-])${clean.from.startsWith('@') ? '(?<![\\w.+-]@)' : ''}${part}(?![\\w-]|\\.[\\w-])`, 'i')
    return (await said(c)).some((w) => there.test(w)) ? null : 'not-in-the-persons-words: only the person can name this sender. Ask them for the address'
  }
  /** Forge looks for new emails by itself only at Google, where somebody vouches for the sender. */
  const atOutlook = async (c: { orgId: string; userId: string }): Promise<string | null> => ((await o.google.outlook?.(c, 'mail')) ? 'outlook-cannot-be-watched' : null)
  return [{
    id: 'mailwatch', name: 'Waiting for emails', about: 'tell when somebody answers; start a job when an email comes',
    actions: {
      list: defineAction({
        returns: all({ answers: list({ id: T, who: T, about: T, state: T, sentence: maybe(T) }), starts: list({ id: T, from: T, goal: T, status: T }) }),
        risk: 'R', describe: 'What the person waits for by email, and which senders start a job.', args: z.strictObject({}), summary: () => 'Look at what waits for an email',
        run: async (_a, c) => outside({ answers: (await mine(c)).map(answerLine), starts: (await o.starts.list(c)).map((s) => ({ id: s.id, from: s.from, words: s.words, goal: s.goal, status: s.status, reason: s.reason })) }),
      }),
      answer: defineAction({
        returns: all({ id: T, waiting: YES }),
        risk: 'D', describe: 'Wait for somebody’s answer by email, such as "wait for Ravi’s approval of Q-184 by Thursday". The person is told when it comes, or when the day has passed. Nothing is sent.',
        args: z.strictObject({
          name: line(100).min(2).describe('As the person calls them'), address: z.string().max(254).describe('Their address: from the person or from contacts__search'), about: line(200).min(1).describe('What it is about, as the person wrote it, such as Q-184'),
          quote: z.string().min(5).max(1000).describe('The person’s own sentence that asks for this, word for word'), until: z.iso.datetime({ offset: true }).nullable().describe('From calendar__when, or null'),
        }),
        summary: (a) => `Wait for ${a.name}'s answer about ${a.about}`,
        run: async (a, c) => {
          const away = await atOutlook(c)
          if (away) throw new NotDoneError(away)
          const own = await said(c)
          const known = await knownOf(o.google, o.db, { ...c, now: new Date(now()) }, own, [a.address], null)
          const fits = nameFits(known, a.name, a.address)
          if (fits !== 'yes') throw new NotDoneError(fits === 'other-name' ? 'address-of-somebody-else: this address belongs to another name. Look the person up in contacts__search' : 'address-not-known: it is not in the person’s words or contacts. Ask them for it')
          const r = await o.db.tx((q) => waitForReply(q, c, { name: a.name, address: a.address, about: a.about, quote: a.quote, until: a.until ? new Date(a.until) : null, jobId: c.jobId }, own, new Date(now())))
          if (!r.ok) throw new NotDoneError(r.why)
          return done({ id: r.id, waiting: true })
        },
        check: async (a, c) => appeared((await mine(c)).some((w) => w.address === a.address.toLowerCase() && w.about === a.about.trim()), c),
      }),
      start: defineAction({
        returns: all({ id: T, from: T }),
        risk: 'C', describe: 'Start a job each time an email from this sender comes. Only for senders the person named. The job still asks before anything is sent or changed.',
        args: z.strictObject({ from: z.string().max(254).describe('One address, or @firm.example for everybody of a firm'), words: line(200).nullable().describe('Only emails with these words in the subject, or null'), goal: z.string().min(1).max(4000).describe('The full task, as if said new each time') }),
        summary: (a) => `When an email from ${a.from}${a.words ? ` with "${a.words}" in the subject` : ''} comes: ${a.goal.slice(0, 200)}`,
        before: async (a, c) => { const stop = (await atOutlook(c)) ?? (await named(c, a.from)); return stop ? { stop, notes: [] } : { notes: a.from.startsWith('@') ? [{ kind: 'warn', text: `Everybody at ${a.from.slice(1)} can start this job with an email.` }] : [] } },
        run: async (a, c) => {
          const no = (await atOutlook(c)) ?? (await named(c, a.from))
          if (no) throw new NotDoneError(no)
          const [job] = await o.db.tx((q) => q<{ modelId: string | null }>(`SELECT "modelId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.jobId))
          const r = await o.starts.create(c, { from: a.from, words: a.words, goal: a.goal, coworkerId: c.coworkerId, modelId: job?.modelId ?? '', projectId: c.projectId })
          if (!r.ok) throw new NotDoneError(r.why)
          return done({ id: r.id, from: a.from })
        },
        check: async (a, c) => appeared((await o.starts.list(c)).some((s) => s.status === 'on' && s.from === a.from.trim().toLowerCase() && s.goal === a.goal.trim()), c),
      }),
      stop: defineAction({
        returns: all({ stopped: YES }),
        risk: 'C', describe: 'Stop waiting for an answer, or pause a sender that starts a job.', args: z.strictObject({ kind: z.enum(['answer', 'start']), id: z.string().max(60), name: z.string().max(254).describe('`about` of the answer or `from` of the sender, exactly as listed') }),
        summary: (a) => (a.kind === 'answer' ? `Stop waiting for the answer about ${a.name}` : `Emails from ${a.name} start no more jobs`),
        run: async (a, c) => {
          const found = a.kind === 'answer' ? (await mine(c)).find((w) => w.id === a.id && w.state === 'waiting')?.about : (await o.starts.list(c)).find((s) => s.id === a.id)?.from
          if (found === undefined) throw new NotDoneError('not-found')
          if (found !== a.name) throw new NotDoneError('name-does-not-match')
          if (!(a.kind === 'answer' ? await o.db.tx((q) => stopWaiting(q, c, a.id)) : await o.starts.turn(c, a.id, false))) throw new NotDoneError('not-found')
          return done({ stopped: true })
        },
        check: async (a, c) => appeared(a.kind === 'answer' ? !(await mine(c)).some((w) => w.id === a.id && w.state === 'waiting') : (await o.starts.list(c)).find((s) => s.id === a.id)?.status !== 'on', c),
      }),
    },
  }]
}

const WHY = { 'not-proven': 'Google could not confirm the sender', 'answers-itself': 'written by a program', 'too-many-today': 'too many today' } as const
/** Two more parts of the morning brief. */
export const mailWatchParts = (o: Pick<WatchConfig, 'db' | 'starts' | 'now'>): BriefPart[] => [
  {
    name: 'Emails that are held',
    read: async (c): Promise<PartFound> => {
      const held = await o.starts.held(c)
      return held.length === 0 ? { fields: {} } : { fields: { held: held.slice(0, 10).map((h) => ({ from: h.from, subject: h.subject.slice(0, 90), why: WHY[h.why] })) }, notes: [`${held.length === 1 ? '1 email is' : `${held.length} emails are`} held, unread. Only the person can let them start a job.`] }
    },
  },
  {
    name: 'Answers you wait for',
    read: async (c): Promise<PartFound> => {
      const all = (await o.db.tx((q) => awaited(q, c, new Date((o.now ?? Date.now)())))).map(answerLine)
      const why = all.length > 0 ? await o.db.tx((q) => restsBecause(q, c)) : null
      return all.length === 0 ? { fields: {} } : { fields: { answers: all.slice(0, 20).map(({ id: _id, ...x }) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null))) }, ...(why ? { notes: [`Nobody looks for these answers now: ${whyNot(why)}.`] } : {}) }
    },
  },
]

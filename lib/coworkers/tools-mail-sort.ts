/** New emails, sorted into "needs you" and "can wait" (OD4). It only reads: nothing is moved, marked or answered. */
import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { all, list, N, T } from './gives'
import type { GoogleDoor } from './google'
import { labelRank } from './labels'
import { sortMails, toSortable, type Sortable, type Sorted } from './mail-sort'
import type { DoorAnswer, ModelAsk } from './model-door'
import { outside } from './tools-google-kit'
import { type ActionDef, defineAction, NotDoneError, type ToolContext } from './tools'
import { stamp } from './words'

/** One question to the model of this job, through the model door. `key` keeps the answer for a second run of the same step. */
export type AskModel = (ctx: ToolContext, key: string, ask: ModelAsk) => Promise<DoorAnswer>
export const MOST_SORTED = 50
/** A tool may run two minutes. What is not sorted by then is shown as not sorted. */
const SORT_FOR_MS = 80_000

export interface NewMail { total: number; orMore: boolean; sorted: Sorted[]; notes: string[]; /** The emails themselves, for code to look into. */ mails: Sortable[] }
const brief = (at: Date): string => { const [, day, month, , time] = /^\S+ (\d+) (\S{3})\S* (\d+), (\d\d:\d\d)/.exec(stamp(at)) ?? []; return `${day} ${month}, ${time}` }
const cut = (s: string, most: number): string => (s.length > most ? `${s.slice(0, most - 1)}…` : s)
export const lineOf = (s: Sorted): Record<string, string> => ({ id: s.id, from: cut(s.from, 40), subject: cut(s.subject, 90), at: brief(s.at), why: s.why })
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** The model reads emails while the tool runs, so the job must count as private now, not only after this step. */
export const nowPrivate = (q: Query, c: ToolContext): Promise<unknown> => q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "sawOutsideText" = true WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.jobId, labelRank('private'))

export async function sortNew(g: GoogleDoor, db: CoworkerDb, ask: AskModel | null, c: ToolContext, o: { since: Date; now: () => number; most?: number; forMs?: number }): Promise<NewMail> {
  const most = o.most ?? MOST_SORTED
  const until = o.now() + (o.forMs ?? SORT_FOR_MS)
  const come = async (full: boolean) => g.mail.fresh(c, o.since, most, full)
  const got = await come(g.mail.whole).catch((e: unknown) => { if (g.mail.whole && e instanceof NotDoneError && e.message === 'google-does-not-allow-this') return come(false); throw e })
  const me = await g.mail.me(c).catch(() => '')
  const sent = await g.mail.sent(c).then((r) => r.messages, () => [])
  const name = await db.tx(async (q) => {
    await nowPrivate(q, c)
    return (await q<{ name: string | null }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.userId))[0]?.name ?? ''
  })
  const mails = got.mails.filter((m) => !m.labels.includes('SENT') && !m.labels.includes('DRAFT')).map((m) => toSortable(m, { name, address: me }, sent))
  // The person's own answers may lie in the inbox too. They are no news.
  const total = got.total - (got.mails.length - mails.length)
  let why = ''
  const sorted = await sortMails(mails, {
    person: `${name} <${me}>`.trim(), now: o.now, until, signal: c.signal,
    // The email's own id stands in the key: a second run after a crash must never give one email the answer of another.
    ask: async (m, a) => { const said: DoorAnswer = ask ? await ask(c, `sort:${c.actionId}:${m.id}`, a) : { ok: false, why: 'model-away', message: '' }; if (!said.ok) why = said.why; return said },
  })
  const open = sorted.filter((s) => s.by === 'nobody').length
  return {
    total, orMore: got.orMore, sorted, mails,
    notes: [
      ...(total > mails.length || got.orMore ? [`There are ${got.orMore ? 'more than ' : ''}${plural(total, 'new email')}. Only the newest ${mails.length} were looked at.`] : []),
      ...(open > 0 ? [`${plural(open, 'email')} could not be sorted${why === 'private-content' ? ', because the model of this job may not read emails' : ''}. They stand under "needs you".`] : []),
      ...(mails.some((m) => m.seen === 'preview') ? ['Sorted from short previews only, not from the whole emails.'] : []),
    ],
  }
}

export function mailSorting(g: GoogleDoor, db: CoworkerDb, ask: AskModel | null, now: () => number): Record<string, ActionDef<never>> {
  return {
    sort: defineAction({
      returns: all({ total: N, needsYou: list({ id: T, from: T, subject: T, why: T }), canWait: list({ id: T, from: T, subject: T, why: T }), notes: z.array(T) }),
      risk: 'R', describe: 'Sort the new emails in the inbox into what needs the person and what can wait, with a reason for each. Say the notes to the person. Nothing is moved.',
      args: z.strictObject({ hours: z.number().int().min(1).max(168).describe('How far back, such as 24') }), summary: (a) => `Sort the new emails of the last ${a.hours} hours`,
      run: async (a, c) => {
        const r = await sortNew(g, db, ask, c, { since: new Date(now() - a.hours * 3_600_000), now })
        const of = (sort: Sorted['sort']): Array<Record<string, string>> => r.sorted.filter((s) => s.sort === sort).map(lineOf)
        // Only the top lines were shown to the coworker, so these count as listed, not as read.
        return { ...outside({ total: r.total, notes: r.notes, needsYou: of('needs-you'), canWait: of('can-wait') }), cover: { listed: r.sorted.map((s) => ({ id: s.id, name: s.subject, kind: 'email' as const })), more: r.total > r.sorted.length || r.orMore } }
      },
    }),
  }
}

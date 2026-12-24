/**
 * "Wait for Ravi's approval of Q-184 by Thursday" (OB27). Code checks who wrote and what it is about; whether it is a yes is
 * only a hint, and the person sees the sentence itself. Nothing is sent and nothing is decided here. If no answer comes in
 * time, that is said once.
 *
 * For others who build on this: `waitForReply` begins to wait, `awaited` lists, `stopWaiting` ends it.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import type { MailWho, RawMail } from './google-mail'
import { addresses } from './mail-address'
import { lookFrom, offFor } from './mail-look'
import { answersItself, senderOf } from './mail-proof'
import { header, mailText } from './mail-text'
import { tell } from './notify'
import type { Person } from './passkeys'
import { cutText } from './record'
import { hintOf, wantsYes, type Hint } from './reply-hint'
import { whyNot } from './why-not'
import { dayInWords, INDIA, inZone } from './zones'

const MOST = 40
const DAY = 86_400_000
/** An answer may still come after the day; then nobody looks any more. */
const KEPT_DAYS = 60
const AFTER_DAYS = 14
const WITHOUT_A_DAY = 60
const LINK = '/dashboard/coworkers?awaited=1'

export interface WaitInput {
  /** As the person calls them, such as "Ravi". */
  name: string
  address: string
  /** What it is about, such as "Q-184". */
  about: string
  /** The person's own sentence that asks for this. */
  quote: string
  until: Date | null
  jobId?: string | null
}
export type WaitFailure = 'not-in-the-persons-words' | 'name-not-in-the-sentence' | 'subject-not-in-the-sentence' | 'not-an-address' | 'already-past' | 'too-many'
export interface Awaited { id: string; name: string; address: string; about: string; quote: string; until: Date | null; state: 'waiting' | 'came' | 'over'; late: boolean; /** Theirs, word for word. */ sentence: string | null; /** Only where a yes is awaited, and only a hint. */ hint: Hint | null; cameAt: Date | null; mailId: string | null; /** An email in this name came that Google could not confirm. */ doubt: Date | null; /** The job that writes a reminder to them. */ nudge: string | null }
export interface MailFrom { from: (w: MailWho, address: string, since: Date, most: number) => Promise<RawMail[]>; get: (w: MailWho, id: string, full: boolean) => Promise<RawMail> }
interface Row { id: string; name: string; address: string; about: string; quote: string; until: Date | null; state: Awaited['state'] | 'stopped'; since: Date; lateAt: Date | null; sentence: string | null; hint: Hint | null; cameAt: Date | null; mailId: string | null; doubtAt: Date | null; createdAt: Date; nudgeJobId: string | null }

const flat = (s: string): string => s.normalize('NFC').toLowerCase().replace(/[\s\u00a0]+/g, ' ').trim()
/** "Q-184", "Q184" and "q 184" are one; "Q-1840" and "FAQ-184" are others. */
export function aboutKey(about: string): RegExp | null {
  const pieces = flat(about).match(/\p{N}+|[\p{L}\p{M}]+/gu)
  return pieces ? new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pieces.join('[\\s\\-_/.#:]*')}(?![\\p{L}\\p{M}\\p{N}])`, 'iu') : null
}
const holds = (text: string, part: string): boolean => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}\\p{N}])`, 'iu').test(text)

/** `own`: everything the person wrote. The sentence, the name and the subject must stand there: a coworker cannot make them up. */
export async function waitForReply(q: Query, who: Person, a: WaitInput, own: readonly string[], now: Date): Promise<{ ok: true; id: string } | { ok: false; why: WaitFailure }> {
  const no = (why: WaitFailure) => ({ ok: false as const, why })
  const quote = flat(a.quote)
  if (quote.length < 5 || !own.some((w) => flat(w).includes(quote))) return no('not-in-the-persons-words')
  if (a.name.trim().length < 2 || !holds(quote, flat(a.name))) return no('name-not-in-the-sentence')
  const key = aboutKey(a.about)
  if (!key || !key.test(quote)) return no('subject-not-in-the-sentence')
  const [to, ...more] = addresses(a.address)
  if (!to || more.length > 0) return no('not-an-address')
  if (a.until && a.until <= now) return no('already-past')
  await q(`SELECT pg_advisory_xact_lock(7252, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  const open = await q<{ id: string; address: string; about: string }>(`SELECT "id","address","about" FROM "CoworkerReplyWait" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" = 'waiting'`, who.orgId, who.userId)
  const same = open.find((w) => w.address === to.address && flat(w.about) === flat(a.about))
  if (same) {
    // Asked for again, such as with another day: one wait, the newer day.
    await q(`UPDATE "CoworkerReplyWait" SET "until" = $4::timestamptz, "quote" = $5, "lateAt" = NULL WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3`, same.id, who.orgId, who.userId, a.until?.toISOString() ?? null, a.quote.trim().slice(0, 1000))
    return { ok: true, id: same.id }
  }
  if (open.length >= MOST) return no('too-many')
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerReplyWait" ("id","organizationId","userId","jobId","name","address","about","quote","until","state","since","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,'waiting',$10::timestamptz,$10::timestamptz)`,
    id, who.orgId, who.userId, a.jobId ?? null, a.name.trim().slice(0, 100), to.address, a.about.trim().slice(0, 200), a.quote.trim().slice(0, 1000), a.until?.toISOString() ?? null, now.toISOString(),
  )
  await lookFrom(q, who, now)
  return { ok: true, id }
}

const view = (r: Row): Awaited => ({ id: r.id, name: r.name, address: r.address, about: r.about, quote: r.quote, until: r.until, state: r.state as Awaited['state'], late: r.lateAt !== null && r.state !== 'came', sentence: r.sentence, hint: wantsYes(r.quote) ? r.hint : null, cameAt: r.cameAt, mailId: r.mailId, doubt: r.doubtAt, nudge: r.nudgeJobId })
/** What the person waits for, and answers of the last days. */
export async function awaited(q: Query, who: Person, now: Date): Promise<Awaited[]> {
  return (await q<Row>(`SELECT * FROM "CoworkerReplyWait" WHERE "organizationId" = $1 AND "userId" = $2 AND ("state" = 'waiting' OR ("state" IN ('came','over') AND "changedAt" > $3::timestamptz)) ORDER BY "until" NULLS LAST, "createdAt", "id" LIMIT 100`, who.orgId, who.userId, new Date(now.getTime() - 3 * DAY).toISOString())).map(view)
}
/** Why nobody looks for these answers now, or null. */
export const restsBecause = async (q: Query, who: Person): Promise<string | null> => (await offFor(q, who))('mailwatch')
export async function stopWaiting(q: Query, who: Person, id: string): Promise<boolean> {
  return (await q(`UPDATE "CoworkerReplyWait" SET "state" = 'stopped' WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "state" = 'waiting' RETURNING "id"`, id, who.orgId, who.userId)).length === 1
}

export class ReplyWatch {
  readonly name = 'awaited answers'
  readonly tool = 'mailwatch'
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; mail: MailFrom; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** Once an hour. What was answered or given up long ago is nobody's business any more. */
  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerReplyWait" WHERE "state" <> 'waiting' AND COALESCE("changedAt", "createdAt") < $1::timestamptz`, new Date(this.now() - KEPT_DAYS * DAY).toISOString()))
  }

  async lookFor(who: Person): Promise<boolean> {
    const open = await this.open(who)
    for (const address of new Set(open.map((w) => w.address))) {
      const mine = open.filter((w) => w.address === address)
      const since = new Date(Math.min(...mine.map((w) => w.since.getTime())))
      const mails = [...await this.cfg.mail.from(who, address, since, 30)].sort((a, b) => a.at.getTime() - b.at.getTime())
      for (const top of mails) await this.read(who, mine, address, top)
      // What was read once is not read again at the next look.
      const last = mails.at(-1)?.at
      if (last) await this.cfg.db.tx((q) => q(`UPDATE "CoworkerReplyWait" SET "since" = GREATEST("since", $4::timestamptz) WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = ANY($3::text[])`, who.orgId, who.userId, mine.map((w) => w.id), last.toISOString()))
    }
    const now = new Date(this.now())
    for (const w of open) await this.day(who, w, now)
    return open.length > 0
  }

  private open(who: Person): Promise<Row[]> {
    return this.cfg.db.tx((q) => q<Row>(`SELECT * FROM "CoworkerReplyWait" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" = 'waiting' ORDER BY "createdAt", "id"`, who.orgId, who.userId))
  }

  /** Forge could not look. The day passes all the same, and then the person hears just that, not "no answer". */
  async trouble(who: Person, why: string | null): Promise<void> {
    if (why === null) return
    const now = new Date(this.now())
    for (const w of await this.open(who)) if (w.until && w.until <= now && w.lateAt === null) {
      await this.change(who, w, `"lateAt" = $4::timestamptz`, [now.toISOString()], { title: `Did ${w.name} answer? Forge could not look`, body: `You wanted it by ${dayInWords(inZone(w.until.getTime(), INDIA).date)}: ${w.about}. Forge could not look because ${whyNot(why)}. Please look yourself.` })
    }
  }

  private async read(who: Person, waits: Row[], address: string, top: RawMail): Promise<void> {
    const open = waits.filter((w) => top.at > w.since)
    if (open.length === 0 || top.labels.includes('SENT') || answersItself(top.payload)) return
    const subject = header(top.payload, 'Subject') ?? ''
    if (senderOf(top.payload).proven !== address) {
      // Anybody can write under this name. It is never taken for an answer, and never kept quiet.
      for (const w of open) if (w.doubtAt === null && aboutKey(w.about)!.test(subject)) {
        await this.change(who, w, `"doubtAt" = $4::timestamptz`, [top.at.toISOString()], { title: `Is this from ${w.name}?`, body: `An email in the name of ${address} came about ${w.about}, but Google could not confirm the sender. It does not count as an answer.` })
        w.doubtAt = top.at
      }
      return
    }
    const mail = await this.cfg.mail.get(who, top.id, true)
    const t = mail.whole ? mailText(mail.payload, subject) : { own: mail.snippet, words: mail.snippet, older: '' }
    for (const w of open) {
      const key = aboutKey(w.about)!
      const direct = key.test(subject) || key.test(t.own)
      if (!direct && !key.test(t.older)) continue
      // Their own words only: an older email quoted alone may be the person's own question.
      const found = hintOf(t.words)
      // Only the quoted older email names it: then this answer may be about something else in that talk.
      const hint: Hint = direct ? found.hint : 'unclear'
      const settled = !wantsYes(w.quote) || hint !== 'unclear'
      const sentence = found.sentence || '(no text)'
      await this.change(who, w, `"state" = $4, "sentence" = $5, "hint" = $6, "cameAt" = $7::timestamptz, "mailId" = $8, "since" = $7::timestamptz, "changedAt" = $9::timestamptz`,
        [settled ? 'came' : 'waiting', sentence, hint, top.at.toISOString(), top.id, new Date(this.now()).toISOString()],
        { title: `${w.name} wrote about ${w.about}`, body: `"${sentence.slice(0, 160)}"${settled ? '' : ' It is not clear if this is a yes. Forge goes on waiting.'}` })
      w.since = settled ? new Date(8.64e15) : top.at
      w.sentence = sentence
      if (settled) w.state = 'came'
    }
  }

  private async day(who: Person, w: Row, now: Date): Promise<void> {
    if (w.state !== 'waiting') return
    if (w.until && w.until <= now && w.lateAt === null) {
      await this.change(who, w, `"lateAt" = $4::timestamptz`, [now.toISOString()], { title: `No answer from ${w.name} yet`, body: `You wanted it by ${dayInWords(inZone(w.until.getTime(), INDIA).date)}: ${w.about}.${w.sentence ? ' They wrote, but it was not clear.' : ''} Nothing was sent to them.` })
    }
    if (now.getTime() > (w.until ? w.until.getTime() + AFTER_DAYS * DAY : w.createdAt.getTime() + WITHOUT_A_DAY * DAY)) await this.change(who, w, `"state" = 'over', "changedAt" = $4::timestamptz`, [now.toISOString()], null)
  }

  /** Only while it still waits: the person may have ended it, or another worker may have been faster. */
  private async change(who: Person, w: Row, set: string, values: unknown[], bell: { title: string; body: string } | null): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      const done = await q(`UPDATE "CoworkerReplyWait" SET ${set} WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "state" = 'waiting' RETURNING "id"`, w.id, who.orgId, who.userId, ...values)
      if (done.length === 1 && bell) await tell(q, who, { title: cutText(bell.title, 120), body: cutText(bell.body, 300), link: `${LINK}&id=${w.id}` }, new Date(this.now()))
    })
  }
}

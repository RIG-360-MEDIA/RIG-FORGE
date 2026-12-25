/**
 * What code looks up before the person is asked about an email or an invitation: do the details hold (the email answered,
 * the draft), who gets it, and which day it really is. It only reads. The card then shows it; certain mistakes never
 * become a card at all.
 */
import type { CoworkerDb } from './db'
import { dayInWords, goodZone, INDIA, inZone } from './zones'
import { whenInWords, whenSaid } from './day-words'
import { JOB_FAMILY } from './job-family'
import type { GoogleDoor } from './google'
import { addresses, type Who } from './mail-address'
import { header, type MailPart } from './mail-text'
import { secretsIn, whoNotes, type Known } from './mail-who'
import { ownWords, type OwnWords } from './own-words'
import { rows } from './tools-google-kit'
import { NotDoneError, type BeforeContext, type CardNote, type Noted } from './tools'

/** So many strangers are looked up one by one. */
const MOST_LOOKED_UP = 12

/** A clear mistake stops here; when Google does not answer, the person is told instead. */
export async function holds(...checks: Array<() => Promise<unknown>>): Promise<string | null> {
  for (const c of checks) {
    try { await c() } catch (e) { if (e instanceof NotDoneError && !/not-answering|busy/.test(e.message)) return e.message; throw e }
  }
  return null
}

/** The person may have several accounts, so the card says from which one it goes. */
export async function whoseAccount(g: GoogleDoor, c: BeforeContext, part: 'mail' | 'calendar'): Promise<CardNote[]> {
  const account = (await g.account?.(c, part)) ?? null
  return account === null ? [] : [{ kind: 'info', text: part === 'mail' ? `Outlook mail of ${account}.` : `Outlook calendar of ${account}.` }]
}

const peopleOf = (p: MailPart): Who[] => ['From', 'Reply-To', 'To', 'Cc'].flatMap((h) => addresses(header(p, h)))

/** Each source by itself: one that fails is named, the others still count. */
export async function knownOf(g: GoogleDoor, db: CoworkerDb, c: BeforeContext, said: readonly string[], to: readonly string[], answers: string | null): Promise<Known> {
  const unseen: string[] = []
  const or = async <X>(what: string, p: () => Promise<X>, none: X): Promise<X> => { try { return await p() } catch { unseen.push(what); return none } }
  const all = [...new Set(to.map((a) => a.toLowerCase()))]
  const own = await or('your own address', () => g.mail.me(c), '')
  const talk = answers === null ? null : await or('this talk', async () => {
    const m = await g.mail.get(c, answers, false)
    const mails = await g.mail.thread(c, m.thread).then((t) => t.mails, () => [m])
    return [...new Map([...mails, m].flatMap((x) => peopleOf(x.payload)).map((w) => [w.address, w])).values()]
  }, null)
  const { colleagues, project } = await or('your colleagues', () => db.tx(async (q) => ({
    colleagues: await q<Who>(`SELECT COALESCE("name", '') AS "name", lower("email") AS "address" FROM "User" WHERE "organizationId" = $1 AND "isActive" AND lower("email") = ANY($2::text[])`, c.orgId, all),
    project: c.projectId === null ? [] : await q<Who>(`SELECT DISTINCT COALESCE(u."name", '') AS "name", lower(u."email") AS "address" FROM "User" u JOIN "ProjectMember" m ON m."userId" = u."id" JOIN "Project" p ON p."id" = m."projectId" WHERE p."id" = $2 AND p."organizationId" = $1 AND u."organizationId" = $1 AND u."isActive" LIMIT 60`, c.orgId, c.projectId),
  })), { colleagues: [] as Who[], project: [] as Who[] })
  const settled = new Set([own, ...(talk ?? []), ...colleagues, ...project].map((x) => (typeof x === 'string' ? x : x.address)))
  const open = all.filter((a) => !settled.has(a)).slice(0, MOST_LOOKED_UP)
  const card = (r: { contacts: ReadonlyArray<Record<string, unknown>> }): Who[] => r.contacts.flatMap((x) => (typeof x.email === 'string' && x.email !== '' ? [{ name: String(x.name ?? ''), address: x.email.toLowerCase() }] : []))
  const find = async (words: string): Promise<Who[]> => card(await g.contacts.search(c, words) as unknown as { contacts: Array<Record<string, unknown>> })
  const contacts = await or('your contacts', async () => {
    const found = (await Promise.all(open.map(find))).flat()
    // The first names too: there may be a second Ravi.
    const firsts = [...new Set([...found.filter((w) => all.includes(w.address)), ...(talk ?? []), ...colleagues].filter((w) => all.includes(w.address)).map((w) => w.name.split(/\s+/)[0] ?? '').filter((n) => n.length > 2))].slice(0, 5)
    // An address one letter off is not found by itself, but its beginning may be.
    const near = open.filter((a) => !found.some((f) => f.address === a)).map((a) => a.slice(0, Math.max(3, Math.floor(a.indexOf('@') / 2))))
    return [...found, ...(await Promise.all([...firsts, ...new Set(near)].map(find))).flat()]
  }, [] as Who[])
  const strangers = open.filter((a) => !contacts.some((w) => w.address === a))
  const newest = strangers.length === 0 ? [] : await or('the emails you sent', async () => (await g.mail.sent(c)).messages, [])
  const before = new Set(newest.flatMap((m) => [...addresses(m.to), ...addresses(m.cc)]).map((w) => w.address))
  const wide = strangers.filter((a) => !before.has(a))
  const whole = g.wholeMail ? await g.wholeMail(c).catch(() => false) : g.mail.whole
  if (wide.length > 0 && whole) await or('older sent emails', async () => { for (const a of wide) if ((await g.mail.search(c, `in:sent (to:${a} OR cc:${a})`)).messages.length > 0) before.add(a) }, undefined)
  else if (wide.length > 0) unseen.push('older sent emails')
  const foundIn = new Map<string, string>()
  await or('where it came from', () => db.tx(async (q) => {
    for (const a of wide.filter((x) => !before.has(x))) {
      const [r] = await q<{ summary: string }>(`${JOB_FAMILY} SELECT "summary" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "status" = 'done' AND strpos(lower("result"::text), $3) > 0 ORDER BY "createdAt", "id" LIMIT 1`, c.orgId, c.jobId, a)
      if (r) foundIn.set(a, r.summary.replace(/\s+/g, ' ').slice(0, 120))
    }
  }), undefined)
  return { own, said, talk, colleagues, contacts, before, foundIn, project, unseen }
}

/** A coworker that is not sure its email went out sends it once more, in slightly other words. The person hears of the first one before they say yes. */
async function sentBefore(db: CoworkerDb, c: BeforeContext, to: readonly string[]): Promise<CardNote[]> {
  const [last] = await db.tx((q) => q<{ to: string[]; subject: string; at: Date; since: boolean }>(
    `${JOB_FAMILY} SELECT x."to", a."args"->>'subject' AS "subject", a."finishedAt" AS "at",
       EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM family) AND m."role" = 'person' AND m."createdAt" > a."finishedAt") AS "since"
     FROM "CoworkerAction" a, LATERAL (SELECT array_agg(DISTINCT lower(e)) AS "to" FROM jsonb_path_query(a."args", 'lax $.to[*]') v, LATERAL (SELECT v #>> '{}' AS e) y WHERE lower(e) = ANY($3::text[])) x
     WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."tool" IN ('mail','mailbox') AND a."risk" = 'S' AND a."status" = 'done' AND x."to" IS NOT NULL
     ORDER BY a."finishedAt" DESC, a."id" LIMIT 1`, c.orgId, c.jobId, to.map((t) => t.toLowerCase())))
  if (!last) return []
  return [{ kind: last.since ? 'info' : 'warn', text: `This job has already sent an email to ${last.to.slice(0, 3).join(', ')}: "${clean(last.subject).slice(0, 100)}", ${whenInWords(inZone(last.at.getTime(), INDIA))}. This is one more.` }]
}

/** For an email: who gets it, and whether a password stands in it. */
export async function beforeSending(g: GoogleDoor, db: CoworkerDb, c: BeforeContext, a: { to: readonly string[]; text: string; subject: string }, answers: string | null): Promise<Noted> {
  const said = (await ownWords(db, c)).map((w) => w.text)
  const secret = secretsIn(`${a.subject}\n${a.text}`, said)
  if (secret.stop) return { stop: 'a-secret-in-the-text: there is a password, code or key in it that the person did not write themselves. Take it out', notes: [] }
  const earlier = await sentBefore(db, c, a.to)
  return { notes: [...secret.notes.filter((n) => n.kind === 'warn'), ...earlier.filter((n) => n.kind === 'warn'), ...whoNotes(a.to, await knownOf(g, db, c, said, a.to, answers)), ...await whoseAccount(g, c, 'mail'), ...[...earlier, ...secret.notes].filter((n) => n.kind === 'info')] }
}

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()
/** Pieces of the person's words that name one day. A long message is read line by line, so that two dates do not hide each other. */
function daysSaid(own: readonly OwnWords[], zone: string): Array<{ words: string; when: ReturnType<typeof whenSaid> & { ok: true } }> {
  return own.flatMap((w) => w.text.split(/[\n.!?।]+(?=\s|$)|,\s+(?=and |then |phir |और )/u).map(clean).filter((x) => x !== '' && x.length < 300).flatMap((words) => {
    const when = whenSaid(words, w.at.getTime(), zone)
    // "At 4" alone, or a bare number, says nothing about the day.
    return when.ok && !when.notes.includes('no day was named') ? [{ words, when }] : []
  }))
}

/** For an event: the day in words, set against the days the person named. */
export async function dayNotes(g: GoogleDoor, db: CoworkerDb, c: BeforeContext, e: { start: string; end: string }, except?: string): Promise<CardNote[]> {
  const zone = goodZone(await g.calendar.zone(c).catch(() => INDIA))
  const [start, end] = [Date.parse(e.start), Date.parse(e.end)]
  const l = inZone(start, zone)
  const till = inZone(end, zone)
  const warn = (text: string): CardNote => ({ kind: 'warn', text })
  const out: CardNote[] = [{ kind: 'info', text: `${whenInWords(l)} to ${till.date === l.date ? till.time : whenInWords(till)}${zone === INDIA ? ' (Indian time)' : ` (${zone})`}.` }]
  if (start < c.now.getTime()) out.push(warn('This time has already passed.'))
  if (l.time < '07:00' || l.time >= '22:00') out.push(warn(`It begins at ${l.time}, at night.`))
  const said = daysSaid(await ownWords(db, c), zone)
  const fits = said.find((s) => s.when.date === l.date || s.when.other === l.date)
  if (said.length > 0 && !fits) { const s = said.at(-1)!; out.push(warn(`You wrote "${s.words.slice(0, 120)}": that is ${dayInWords(s.when.date)}, not ${dayInWords(l.date)}.`)) }
  if (fits?.when.other) out.push(warn(`You wrote "${fits.words.slice(0, 120)}". That may also mean ${dayInWords(fits.when.date === l.date ? fits.when.other : fits.when.date)}.`))
  if (fits?.when.time && fits.when.sure && fits.when.date === l.date && fits.when.time !== l.time) out.push(warn(`You wrote "${fits.words.slice(0, 120)}": that is ${fits.when.time}, not ${l.time}.`))
  const others = await g.calendar.list(c, { from: e.start, to: e.end, words: null }).then(rows, () => null)
  if (others === null) out.push({ kind: 'info', text: 'Forge could not see whether something else is at that time.' })
  else for (const o of others.filter((x) => x.id !== except && String(x.start).includes('T') && Date.parse(String(x.start)) < end && Date.parse(String(x.end)) > start).slice(0, 3)) out.push(warn(`At the same time you have "${String(o.title).slice(0, 100)}".`))
  return out
}

/** Email, calendar, contacts and Drive (F09, F10, T16 to T18, T20). Anything another person will see needs a yes. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { openFile } from './files'
import type { Busy, GoogleDoor } from './google'
import { all, ANY, list, maybe, N, T, YES } from './gives'
import { appeared, inList, LIST_MAX, sameText } from './look-back'
import type { AskReader } from './reader'
import { type LookContext, type LookedBack, defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'
import { askMailAction } from './web-ask'

const id = z.string().min(1).max(200)
const email = z.string().max(254).email()
const at = z.iso.datetime({ offset: true }).describe('With the time zone, such as 2027-01-15T10:00:00+05:30')
const span = { from: at, to: at }
const line = (max: number) => z.string().max(max).refine((s) => !/[\p{Cc}\u2028\u2029]/u.test(s), 'one line only')
const MIME: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', png: 'image/png', jpg: 'image/jpeg', csv: 'text/csv', txt: 'text/plain', md: 'text/plain', json: 'application/json', xml: 'application/xml',
}
/** Gmail takes 25 MB with the packing, so 18 MB of files. */
const MAX_ATTACHED = 18 * 1024 * 1024
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null)) as unknown
/** Mail, invitations and shared files are written by anyone. */
const outside = (result: unknown): ToolOutcome => ({ result: plain(result), label: 'private', outsideText: true })
/** What was listed or opened, for the count. The shape is the service's own, so it is read with care. */
const rows = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object') : [])
const thing = (r: Record<string, unknown>, kind: 'email' | 'file') => ({ id: String(r.id), name: String((kind === 'email' ? r.subject : r.name) || r.id), kind })
const listedIn = (o: ToolOutcome, field: string, kind: 'email' | 'file'): ToolOutcome => { const r = o.result as Record<string, unknown> | null; const all = rows(r?.[field]).filter((x) => x.isFolder !== true); return { ...o, cover: { listed: all.map((x) => thing(x, kind)), more: typeof r?.matches === 'number' && r.matches > all.length } } }
const done = (result: unknown): ToolOutcome => ({ result: plain(result), label: 'private', outsideText: false })
const order = (a: { start: string; end: string }): boolean => Date.parse(a.end) > Date.parse(a.start)

/** For watching one sender: the newest mails that Google finds for this address. Who really sent them is checked by the watch. */
export const mailLook = (g: GoogleDoor) => async (who: { orgId: string; userId: string }, from: string): Promise<Array<{ id: string; from: string; subject: string; date: string }>> => {
  const r = plain(await g.mail.search({ orgId: who.orgId, userId: who.userId }, `from:${from}`)) as { messages?: unknown } | null
  return rows(r?.messages).map((m) => ({ id: String(m.id), from: String(m.from ?? ''), subject: String(m.subject ?? '(no subject)'), date: String(m.date ?? '') }))
}

/** India has one time zone and no clock changes. */
const OFFSET = 330 * 60_000
const DAY = 86_400_000
export function freeSlots(busy: readonly Busy[], a: { from: string; to: string; minutes: number; dayStart: number; dayEnd: number }): string[] {
  const need = a.minutes * 60_000
  const [from, to] = [Date.parse(a.from), Date.parse(a.to)]
  const taken = busy.map((b) => [Date.parse(b.start), Date.parse(b.end)] as const).sort((x, y) => x[0] - y[0])
  const out: string[] = []
  const add = (s: number, e: number): void => { if (e - s >= need) out.push(`${clock(s)} to ${clock(e)}`) }
  for (let d = Math.floor((from + OFFSET) / DAY) * DAY - OFFSET; d < to && out.length < 20; d += DAY) {
    let at = Math.max(from, d + a.dayStart * 3_600_000)
    const end = Math.min(to, d + a.dayEnd * 3_600_000)
    for (const [s, e] of taken) {
      if (e <= at || s >= end) continue
      add(at, s)
      at = Math.max(at, e)
    }
    add(at, end)
  }
  return out.slice(0, 20)
}
const clock = (ms: number): string => `${new Date(ms + OFFSET).toISOString().slice(0, 16)}:00+05:30`

export function googleTools(g: GoogleDoor, db: CoworkerDb, ask?: AskReader): ToolDef[] {
  /** In the "Sent" folder: the same subject, to the same people, after we began. */
  const wasSent = async (a: { to: string[]; subject: string }, c: LookContext): Promise<LookedBack> => {
    const sentTo = (m: Record<string, unknown>): Set<string> => new Set(String(m.to ?? '').toLowerCase().split(/[\s<>,;"]+/))
    return inList(rows((await g.mail.search(c, 'in:sent newer_than:2d')).messages), LIST_MAX.mail, (m) => String(m.date), (m) => { const to = sentTo(m); return sameText(String(m.subject ?? ''), a.subject) && a.to.every((t) => to.has(t.toLowerCase())) }, c)
  }
  /** Same title, start and end. The list holds all events of that time, unless there are too many to list. */
  const inCalendar = async (a: { title: string; start: string; end: string }, c: LookContext): Promise<LookedBack> => {
    const all = rows(await g.calendar.list(c, { from: a.start, to: a.end, words: null }))
    if (all.some((e) => sameText(String(e.title), a.title) && Date.parse(String(e.start)) === Date.parse(a.start) && Date.parse(String(e.end)) === Date.parse(a.end))) return { happened: 'yes' }
    return all.length < LIST_MAX.events ? appeared(false, c) : { happened: 'unknown' }
  }
  /** Drive allows many files with one name, so an older one proves nothing. */
  const inDrive = async (a: { name: string }, c: LookContext): Promise<LookedBack> => {
    const r = (await g.drive.search(c, a.name)) as { results?: unknown }
    return inList(rows(r.results), LIST_MAX.drive, (f) => String(f.modifiedTime), (f) => f.name === a.name, c)
  }
  const attached = async (ctx: ToolContext, files: ReadonlyArray<{ id: string; name: string }>) => {
    const all = await Promise.all(files.map(async (f) => {
      const x = await db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, f.id))
      if (!x || x.name !== f.name) throw new NotDoneError(`no-such-file: ${f.name}`)
      return { filename: x.name, mimeType: MIME[x.type] ?? 'application/octet-stream', content: x.bytes }
    }))
    if (all.reduce((n, f) => n + f.content.length, 0) > MAX_ATTACHED) throw new NotDoneError('files-too-big-for-email')
    return all
  }
  /** The event the person saw on the card must still be that event. */
  const event = async (ctx: ToolContext, e: { id: string; title: string; start: string }): Promise<void> => {
    const now = await g.calendar.get(ctx, e.id)
    if (now.cancelled) throw new NotDoneError('not-found')
    if (now.title !== e.title || Date.parse(now.start) !== Date.parse(e.start)) throw new NotDoneError('changed-meanwhile')
  }
  const eventRef = z.strictObject({ id, title: z.string().max(1000), start: z.string().max(40) }).describe('id, title and start, exactly as listed')
  const eventArgs = { title: line(300).min(1), start: at, end: at, place: z.string().max(500), notes: z.string().max(4000), video: z.boolean().describe('Add a Google Meet link') }
  return [
    {
      id: 'mail', name: 'Email', about: 'find, read and send email',
      actions: {
        search: defineAction({ returns: all({ matches: N, messages: list({ id: T, from: maybe(T), subject: maybe(T), date: maybe(T), snippet: maybe(T), isUnread: YES }) }), risk: 'R', describe: 'Search the person’s Gmail. Words like from:name, is:unread and in:sent work. Shows sender, subject and a short preview only.', args: z.strictObject({ words: z.string().min(1).max(300) }), summary: (a) => `Search your email: ${a.words}`, run: async (a, c) => listedIn(outside(await g.mail.search(c, a.words)), 'messages', 'email') }),
        read: defineAction({ returns: all({ id: T, from: maybe(T), subject: maybe(T), date: maybe(T), body: T }), risk: 'R', describe: 'Sender, date, subject and short preview of one email. The full text is not available.', args: z.strictObject({ message: id }), summary: () => 'Look at an email', run: async (a, c) => { const o = outside(await g.mail.read(c, a.message)); return { ...o, cover: { opened: [{ ...thing({ ...(o.result as object), id: a.message }, 'email'), span: { from: 0, to: 1000, of: 2000 } }] } } } }),
        ...(ask ? { ask: askMailAction({ ask, read: async (c, id) => { const m = (plain(await g.mail.read(c, id)) ?? {}) as Record<string, unknown>; const say = (k: string): string => String(m[k] ?? '').replace(/\s+/g, ' '); return { id, name: say('subject') || id, text: `From: ${say('from')}\nSubject: ${say('subject')}\nDate: ${say('date')}\nPreview: ${say('body')}` } } }) } : {}),
        send: defineAction({
          returns: all({ id: maybe(T), to: T, subject: T }),
          risk: 'S', describe: 'Send an email from the person’s Gmail. Files are files of this job.',
          args: z.strictObject({ to: z.array(email).min(1).max(20), cc: z.array(email).max(20), subject: line(300).min(1), text: z.string().min(1).max(50_000), files: z.array(z.strictObject({ id: z.string().max(60), name: z.string().max(120) })).max(10) }),
          summary: (a) => `Send an email to ${a.to.join(', ')}`, outsideFirm: () => true, outgoing: (a) => [...a.to, ...a.cc].map((value) => ({ kind: 'address' as const, value })),
          check: wasSent,
          run: async (a, c) => done(await g.mail.send(c, { ...a, attachments: await attached(c, a.files) })),
        }),
      },
    },
    {
      id: 'calendar', name: 'Calendar', about: 'meetings: see, find a free time, add, invite, move, cancel',
      actions: {
        list: defineAction({ returns: list({ id: T, title: T, start: maybe(T), end: maybe(T), location: maybe(T), attendees: list({ email: T, status: ANY }) }), risk: 'R', describe: 'Events in a period.', args: z.strictObject({ ...span, words: z.string().max(100).nullable() }), summary: () => 'Look at your calendar', run: async (a, c) => outside(await g.calendar.list(c, a)) }),
        free: defineAction({
          returns: all({ free: z.array(T), unseen: z.array(T) }),
          risk: 'R', describe: 'Times when the person and the others are all free, in Indian time. `unseen` lists people whose calendar cannot be seen: do not call them free.',
          args: z.strictObject({ ...span, people: z.array(email).max(20), minutes: z.number().int().min(5).max(480), dayStart: z.number().min(0).max(23.5).describe('Hour, such as 9.5'), dayEnd: z.number().min(0.5).max(24) }).refine((a) => a.dayEnd > a.dayStart && Date.parse(a.to) - Date.parse(a.from) > 0 && Date.parse(a.to) - Date.parse(a.from) <= 60 * DAY, 'the times do not fit'),
          summary: () => 'Find a free time', run: async (a, c) => { const b = await g.calendar.busy(c, a); return done({ free: freeSlots(b.busy, a), unseen: b.unseen }) },
        }),
        add: defineAction({ returns: all({ id: T, title: T, start: T, end: T }), risk: 'C', describe: 'Put an event in the person’s own calendar. Nobody is invited.', args: z.strictObject(eventArgs).refine(order, 'it ends before it starts'), summary: (a) => `Add "${a.title}" to your calendar`, run: async (a, c) => done(await g.calendar.create(c, { ...a, guests: [] })), check: inCalendar }),
        invite: defineAction({
          returns: all({ id: T, title: T, start: T, end: T }),
          risk: 'S', describe: 'Create an event and send invitations.', args: z.strictObject({ ...eventArgs, guests: z.array(email).min(1).max(50) }).refine(order, 'it ends before it starts'),
          summary: (a) => `Invite ${a.guests.length === 1 ? a.guests[0] : `${a.guests.length} people`} to "${a.title}"`, outsideFirm: () => true, outgoing: (a) => a.guests.map((value) => ({ kind: 'address' as const, value })), run: async (a, c) => done(await g.calendar.create(c, a)), check: inCalendar,
        }),
        move: defineAction({ returns: all({ title: T, start: T, end: T }), risk: 'S', describe: 'Move an event. Its guests are told.', args: z.strictObject({ event: eventRef, start: at, end: at }).refine(order, 'it ends before it starts'), summary: (a) => `Move "${a.event.title}" to ${a.start}`, run: async (a, c) => { await event(c, a.event); return done(await g.calendar.move(c, { id: a.event.id, start: a.start, end: a.end })) }, check: async (a, c) => { const e = await g.calendar.get(c, a.event.id); return appeared(Date.parse(e.start) === Date.parse(a.start) && Date.parse(e.end) === Date.parse(a.end), c) } }),
        cancel: defineAction({ returns: all({ cancelled: YES }), risk: 'X', describe: 'Cancel an event. Its guests are told.', args: z.strictObject({ event: eventRef }), summary: (a) => `Cancel "${a.event.title}"`, run: async (a, c) => { await event(c, a.event); return done(await g.calendar.cancel(c, a.event.id)) }, check: async (a, c) => appeared(await g.calendar.get(c, a.event.id).then((e) => e.cancelled, (e: unknown) => { if (e instanceof NotDoneError && e.message === 'not-found') return true; throw e }), c) }),
      },
    },
    { id: 'contacts', name: 'Contacts', about: 'find a person’s address', actions: { search: defineAction({ returns: all({ contacts: list({ name: T, email: maybe(T), phone: maybe(T) }) }), risk: 'R', describe: 'Find a person’s email or phone in Google contacts.', args: z.strictObject({ words: z.string().min(1).max(100) }), summary: (a) => `Look up ${a.words}`, run: async (a, c) => done(await g.contacts.search(c, a.words)) }) } },
    {
      id: 'drive', name: 'Google Drive', about: 'Google Drive files and folders',
      actions: {
        search: defineAction({ returns: all({ results: list({ id: T, name: T, mimeType: T, url: ANY, isFolder: YES }) }), risk: 'R', describe: 'Find files in Google Drive by name.', args: z.strictObject({ words: z.string().min(1).max(200) }), summary: (a) => `Look in Drive for ${a.words}`, run: async (a, c) => listedIn(outside(await g.drive.search(c, a.words)), 'results', 'file') }),
        list: defineAction({ returns: all({ entries: list({ id: T, name: T, mimeType: T, url: ANY, isFolder: YES }) }), risk: 'R', describe: 'Files in one Drive folder.', args: z.strictObject({ folder: id }), summary: () => 'Look in a Drive folder', run: async (a, c) => listedIn(outside(await g.drive.list(c, a.folder)), 'entries', 'file') }),
        read: defineAction({ returns: all({ id: T, name: T, content: maybe(T) }), risk: 'R', describe: 'Details of a Drive file, and its text if Google allows it.', args: z.strictObject({ file: id }), summary: () => 'Read a Drive file', run: async (a, c) => { const o = outside(await g.drive.read(c, a.file)); const r = o.result as { content?: string | null } | null; return r?.content ? { ...o, cover: { opened: [{ ...thing({ ...r, id: a.file }, 'file'), span: { from: 0, to: r.content.length, of: r.content.length } }] } } : o } }),
        folder: defineAction({ returns: all({ id: T, name: T, url: ANY }), risk: 'C', describe: 'Make a folder in Drive.', args: z.strictObject({ name: line(200).min(1), parent: id.nullable() }), summary: (a) => `Make the Drive folder "${a.name}"`, run: async (a, c) => done(await g.drive.folder(c, a)), check: inDrive }),
        doc: defineAction({ returns: all({ id: T, name: T, url: ANY }), longText: true, risk: 'C', describe: 'Make a Google Doc with this text.', args: z.strictObject({ name: line(200).min(1), text: z.string().min(1).max(100_000), parent: id.nullable() }), summary: (a) => `Make the Google Doc "${a.name}"`, run: async (a, c) => done(await g.drive.doc(c, a)), check: inDrive }),
      },
    },
  ]
}

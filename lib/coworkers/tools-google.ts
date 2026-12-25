/** Email, calendar, contacts and Drive (F09, F10, T16 to T18, T20). Anything another person will see needs a yes. */
import { z } from 'zod'

import { dayNotes, holds, knownOf, whoseAccount } from './before-mail'
import type { CoworkerDb } from './db'
import type { Busy, GoogleDoor, GoogleWho } from './google'
import { changedEvent, leftAs, type EventNow } from './google-event'
import { all, ANY, list, maybe, T, YES } from './gives'
import { inTime } from './in-time'
import { appeared, inList, LIST_MAX, sameText } from './look-back'
import { markOf } from './mail-raw'
import { whoNotes } from './mail-who'
import { ownWords } from './own-words'
import type { AskReader } from './reader'
import { done, email, id, keptAs, line, listedIn, outside, rows, thing } from './tools-google-kit'
import { mailTools } from './tools-mail'
import { calendarWhen } from './tools-when'
import { type BeforeContext, type CardNote, type LookContext, type LookedBack, type Noted, defineAction, NotDoneError, type ToolDef, type ToolOutcome } from './tools'
import { dayInWords, INDIA, inZone } from './zones'

const at = z.iso.datetime({ offset: true }).describe('With the time zone, such as 2027-01-15T10:00:00+05:30')
const span = { from: at, to: at }
const order = (a: { start: string; end: string }): boolean => Date.parse(a.end) > Date.parse(a.start)

/** For watching one sender: the newest mails that Google finds for this address. Who really sent them is checked by the watch. */
export const mailLook = (g: GoogleDoor) => async (who: { orgId: string; userId: string }, from: string): Promise<Array<{ id: string; from: string; subject: string; date: string }>> => {
  const { messages } = await g.mail.search({ orgId: who.orgId, userId: who.userId }, `from:${from}`)
  return messages.map((m) => ({ id: m.id, from: m.from ?? '', subject: m.subject || '(no subject)', date: m.date ?? '' }))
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
  /** Same title, start and end. The list holds all events of that time, unless there are too many to list. */
  const inCalendar = async (a: { title: string; start: string; end: string }, c: LookContext): Promise<LookedBack> => {
    const all = rows(await g.calendar.list(c, { from: a.start, to: a.end, words: null }))
    // Outlook keeps our own mark on it, so there it is found exactly.
    if (all.some((e) => 'madeBy' in e)) return all.some((e) => e.madeBy === markOf(c.actionId)) ? { happened: 'yes' } : all.length < LIST_MAX.events ? appeared(false, c) : { happened: 'unknown' }
    if (all.some((e) => sameText(String(e.title), a.title) && Date.parse(String(e.start)) === Date.parse(a.start) && Date.parse(String(e.end)) === Date.parse(a.end))) return { happened: 'yes' }
    return all.length < LIST_MAX.events ? appeared(false, c) : { happened: 'unknown' }
  }
  /** Drive allows many files with one name, so an older one proves nothing. */
  const inDrive = async (a: { name: string }, c: LookContext): Promise<LookedBack> => {
    const r = (await g.drive.search(c, a.name)) as { results?: unknown }
    return inList(rows(r.results), LIST_MAX.drive, (f) => String(f.modifiedTime), (f) => f.name === a.name, c)
  }
  /** The event the person saw on the card must still be that event. */
  const event = async (ctx: GoogleWho, e: { id: string; title: string; start: string }): Promise<EventNow> => {
    const now = await g.calendar.get(ctx, e.id)
    if (now.cancelled) throw new NotDoneError('not-found')
    if (now.title !== e.title || Date.parse(now.start) !== Date.parse(e.start)) throw new NotDoneError('changed-meanwhile')
    return now
  }
  /** Before the card: the event must still be that one, and the person sees who will be told. */
  const told = async (ctx: BeforeContext, e: { id: string; title: string; start: string }): Promise<Noted> => {
    let guests: string[] = []
    let by = 'Google'
    const stop = await holds(async () => { const now = await event(ctx, e); guests = now.guests; by = now.keptBy ?? by })
    return stop ? { stop, notes: [] } : { notes: [...await whoseAccount(g, ctx, 'calendar'), { kind: 'info', text: guests.length > 0 ? `${by} tells ${guests.length === 1 ? 'this guest' : `these ${guests.length} guests`}: ${guests.slice(0, 20).join(', ')}${guests.length > 20 ? ' and more' : ''}.` : 'Nobody else is invited.' }] }
  }
  /** Read again, as Google keeps it now. When that does not work the event stands all the same, only without a way back. */
  const wayOut = async (c: GoogleWho, id: unknown): Promise<Pick<ToolOutcome, 'undo'>> => {
    if (typeof id !== 'string' || id === '') return {}
    try {
      const e = await inTime(g.calendar.get(c, id), 10_000)
      return e.cancelled || e.guests.length > 0 || e.more ? {} : { undo: { tool: 'calendar', action: 'cancel', args: { event: { id, title: e.title, start: e.start } }, still: leftAs(e) } }
    } catch { return {} }
  }
  /** What the person or a guest put there since would be lost with it. */
  const since = async (c: GoogleWho, id: string, still: unknown): Promise<string | null> => {
    const now = await g.calendar.get(c, id).catch((e: unknown) => { if (e instanceof NotDoneError && e.message === 'not-found') return null; throw e })
    return changedEvent(still, now)
  }
  const calendarName = async (c: GoogleWho): Promise<string> => ((await g.outlook?.(c, 'calendar')) ? 'Outlook Calendar' : 'Google Calendar')
  const movedTo = (where: string, id: string, start: string): { proof?: string } => {
    const said = keptAs(where, id).proof
    if (!said || !Number.isFinite(Date.parse(start))) return {}
    const day = inZone(Date.parse(start), INDIA)
    return { proof: `${where} has it as ${id}, now on ${dayInWords(day.date)} at ${day.time}` }
  }
  const warnFirst = (notes: CardNote[]): CardNote[] => [...notes.filter((n) => n.kind === 'warn'), ...notes.filter((n) => n.kind === 'info')]
  const eventRef = z.strictObject({ id, title: z.string().max(1000), start: z.string().max(40) }).describe('id, title and start, exactly as listed')
  const eventArgs = { title: line(300).min(1), start: at, end: at, place: z.string().max(500), notes: z.string().max(4000), video: z.boolean().describe('Add a link for a video call') }
  return [
    ...mailTools(g, db, { ask }),
    {
      id: 'calendar', name: 'Calendar', about: 'meetings: see, find a free time, add, invite, move, cancel',
      actions: {
        when: calendarWhen(g, db),
        list: defineAction({ returns: list({ id: T, title: T, start: maybe(T), end: maybe(T), location: maybe(T), attendees: list({ email: T, status: ANY }) }), risk: 'R', describe: 'Events in a period.', args: z.strictObject({ ...span, words: z.string().max(100).nullable() }), summary: () => 'Look at your calendar', run: async (a, c) => outside(rows(await g.calendar.list(c, a)).map(({ madeBy: _own, ...e }) => e)) }),
        free: defineAction({
          returns: all({ free: z.array(T), unseen: z.array(T) }),
          risk: 'R', describe: 'Times when the person and the others are all free, in Indian time. `unseen` lists people whose calendar cannot be seen: do not call them free.',
          args: z.strictObject({ ...span, people: z.array(email).max(20), minutes: z.number().int().min(5).max(480), dayStart: z.number().min(0).max(23.5).describe('Hour, such as 9.5'), dayEnd: z.number().min(0.5).max(24) }).refine((a) => a.dayEnd > a.dayStart && Date.parse(a.to) - Date.parse(a.from) > 0 && Date.parse(a.to) - Date.parse(a.from) <= 60 * DAY, 'the times do not fit'),
          summary: () => 'Find a free time', run: async (a, c) => { const b = await g.calendar.busy(c, a); return done({ free: freeSlots(b.busy, a), unseen: b.unseen }) },
        }),
        add: defineAction({ returns: all({ id: T, title: T, start: T, end: T }), risk: 'C', describe: 'Put an event in the person’s own calendar. Nobody is invited.', args: z.strictObject(eventArgs).refine(order, 'it ends before it starts'), summary: (a) => `Add "${a.title}" to your calendar`, before: async (a, c) => ({ notes: warnFirst([...await dayNotes(g, db, c, a), ...await whoseAccount(g, c, 'calendar')]) }), run: async (a, c) => { const made = await g.calendar.create(c, { ...a, guests: [] }); return { ...done(made), ...await wayOut(c, made.id) } }, check: inCalendar }),
        invite: defineAction({
          returns: all({ id: T, title: T, start: T, end: T }),
          risk: 'S', once: true, describe: 'Create an event and send invitations.', args: z.strictObject({ ...eventArgs, guests: z.array(email).min(1).max(50) }).refine(order, 'it ends before it starts'),
          summary: (a) => `Invite ${a.guests.length === 1 ? a.guests[0] : `${a.guests.length} people`} to "${a.title}"`, outsideFirm: () => true, outgoing: (a) => a.guests.map((value) => ({ kind: 'address' as const, value })),
          before: async (a, c) => ({ notes: warnFirst([...await dayNotes(g, db, c, a), ...whoNotes(a.guests, await knownOf(g, db, c, (await ownWords(db, c)).map((w) => w.text), a.guests, null)), ...await whoseAccount(g, c, 'calendar')]) }),
          run: async (a, c) => { const made = await g.calendar.create(c, a); return { ...done(made), ...keptAs(await calendarName(c), made.id) } }, check: inCalendar,
        }),
        move: defineAction({ returns: all({ title: T, start: T, end: T }), risk: 'S', describe: 'Move an event. Its guests are told.', args: z.strictObject({ event: eventRef, start: at, end: at }).refine(order, 'it ends before it starts'), summary: (a) => `Move "${a.event.title}" to ${a.start}`, before: async (a, c) => { const t = await told(c, a.event); return t.stop ? t : { notes: warnFirst([...await dayNotes(g, db, c, a, a.event.id), ...t.notes]) } }, run: async (a, c) => { await event(c, a.event); const now = await g.calendar.move(c, { id: a.event.id, start: a.start, end: a.end }); return { ...outside(now), ...movedTo(await calendarName(c), a.event.id, now.start) } }, check: async (a, c) => { const e = await g.calendar.get(c, a.event.id); return appeared(Date.parse(e.start) === Date.parse(a.start) && Date.parse(e.end) === Date.parse(a.end), c) } }),
        cancel: defineAction({ returns: all({ cancelled: YES }), risk: 'X', describe: 'Cancel an event. Its guests are told.', args: z.strictObject({ event: eventRef }), summary: (a) => `Cancel "${a.event.title}"`, before: (a, c) => told(c, a.event), changedSince: (still, a, c) => since(c, a.event.id, still), run: async (a, c) => { await event(c, a.event); return done(await g.calendar.cancel(c, a.event.id)) }, check: async (a, c) => appeared(await g.calendar.get(c, a.event.id).then((e) => e.cancelled, (e: unknown) => { if (e instanceof NotDoneError && e.message === 'not-found') return true; throw e }), c) }),
      },
    },
    { id: 'contacts', name: 'Contacts', about: 'find a person’s address', actions: { search: defineAction({ returns: all({ contacts: list({ name: T, email: maybe(T), phone: maybe(T) }) }), risk: 'R', describe: 'Find a person’s email or phone in Google contacts.', args: z.strictObject({ words: z.string().min(1).max(100) }), summary: (a) => `Look up ${a.words}`, run: async (a, c) => outside(await g.contacts.search(c, a.words)) }) } },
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

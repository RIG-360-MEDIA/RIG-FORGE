// Email and calendar rules, with a pretend Google that writes down what it was asked to do.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CoworkerDb } from '../../../lib/coworkers/db'
import type { GoogleDoor } from '../../../lib/coworkers/google'
import { COWORKERS } from '../../../lib/coworkers/people'
import { ToolRegistry, type ToolContext } from '../../../lib/coworkers/tools'
import { forgeTools } from '../../../lib/coworkers/tools-forge'
import { freeSlots, googleTools } from '../../../lib/coworkers/tools-google'
import { pcTools } from '../../../lib/coworkers/tools-pc'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { registerTools } from '../../../lib/coworkers/tools-registers'
import { boardTools } from '../../../lib/coworkers/tools-board'
import { libraryTools } from '../../../lib/coworkers/tools-library'
import { appTools } from '../../../lib/coworkers/tools-apps'
import { windowActions } from '../../../lib/coworkers/tools-window'
import { codeTools } from '../../../lib/coworkers/tools-code'
import { folderTools } from '../../../lib/coworkers/tools-folder'
import { computerTools } from '../../../lib/coworkers/tools-computers'
import { tableTools } from '../../../lib/coworkers/tools-tables'
import { oneDriveTools } from '../../../lib/coworkers/tools-onedrive'
import { undoTools } from '../../../lib/coworkers/tools-undo'
import { dayTools } from '../../../lib/coworkers/tools-day'
import { autodeskTools } from '../../../lib/coworkers/tools-autodesk'
import { mailWatchTools } from '../../../lib/coworkers/tools-mail-watch'
import { watchTools } from '../../../lib/coworkers/tools-watch'
import { actionName } from '../../../lib/coworkers/visible'

const did: unknown[] = []
const event = { title: 'Site visit', start: '2027-01-15T10:00:00+05:30', end: '2027-01-15T11:00:00+05:30', guests: [], cancelled: false }
const door = {
  mail: { send: async (_w: unknown, m: unknown) => { did.push(m); return { id: '1' } } },
  calendar: { get: async () => event, move: async (_w: unknown, a: unknown) => { did.push(a); return {} }, cancel: async (_w: unknown, a: unknown) => { did.push(a); return {} }, busy: async () => ({ busy: [], unseen: ['b@x.test'] }), create: async (_w: unknown, a: unknown) => { did.push(a); return {} } },
} as unknown as GoogleDoor
/** One job with one kept file. */
const db = { tx: async (fn: (q: unknown) => unknown) => fn(async (sql: string, ...p: unknown[]) => (/WITH RECURSIVE/.test(sql) ? [{ id: p[1] }] : p[2] === 'f1' ? [{ id: 'f1', name: 'plan.pdf', type: 'pdf', sha256: '', bytes: Buffer.from('%PDF-x'), text: null, notes: [] }] : p[2] === 'big' ? [{ id: 'big', name: 'big.pdf', type: 'pdf', sha256: '', bytes: Buffer.alloc(19 * 1024 * 1024), text: null, notes: [] }] : [])) } as unknown as CoworkerDb
const ctx = { orgId: 'o', userId: 'u', jobId: 'j', actionId: 'a' } as ToolContext
const reg = new ToolRegistry(googleTools(door, db))
const find = (what: string) => reg.find(...(what.split('.') as [string, string]))!
const run = (what: string, args: unknown) => find(what).run(find(what).args.parse(args), ctx)
const ok = (what: string, args: unknown) => find(what).args.safeParse(args).success
const mail = { to: ['a@x.test'], cc: [], subject: 'Plan', text: 'Hello', files: [] as unknown[] }

test('everything another person will see needs a yes', () => {
  assert.deepEqual(['mail.send', 'calendar.invite', 'calendar.move', 'calendar.cancel', 'calendar.add', 'drive.doc'].map((w) => find(w).risk), ['S', 'S', 'S', 'X', 'C', 'C'])
  assert.equal(ok('calendar.add', { title: 'x', start: event.start, end: event.end, place: '', notes: '', video: false, guests: ['a@x.test'] }), false, 'guests cannot be slipped into the quiet one')
})

test('email: only real addresses, one-line subjects, and exactly the files on the card', async () => {
  for (const bad of [{ to: [] }, { to: ['not an address'] }, { to: ['a@x.test, b@x.test'] }, { to: ['a@x.test\nBcc: c@x.test'] }, { subject: 'x\r\nBcc: c@x.test' }, { subject: '' }, { bcc: ['c@x.test'] }]) assert.equal(ok('mail.send', { ...mail, ...bad }), false, JSON.stringify(bad))
  const said = await run('mail.send', { ...mail, files: [{ id: 'f1', name: 'plan.pdf' }] })
  assert.deepEqual((said.result as { files: string[] }).files, ['plan.pdf'], 'the coworker hears what went along, and need not look')
  const sent = did.pop() as { attachments: Array<{ filename: string; mimeType: string }> }
  assert.deepEqual(sent.attachments.map((a) => [a.filename, a.mimeType]), [['plan.pdf', 'application/pdf']])
  await assert.rejects(run('mail.send', { ...mail, files: [{ id: 'f1', name: 'fees.pdf' }] }), /no-such-file/)
  await assert.rejects(run('mail.send', { ...mail, files: [{ id: 'other-job', name: 'plan.pdf' }] }), /no-such-file/)
  await assert.rejects(run('mail.send', { ...mail, files: [{ id: 'big', name: 'big.pdf' }] }), /too-big/)
  assert.deepEqual(did, [])
})

test('calendar: the event on the card must still be the same one, and end after it starts', async () => {
  const ref = { id: 'e', title: 'Site visit', start: '2027-01-15T04:30:00Z' }
  await run('calendar.cancel', { event: ref })
  assert.deepEqual(did.splice(0), ['e'])
  await assert.rejects(run('calendar.cancel', { event: { ...ref, title: 'Lunch' } }), /changed-meanwhile/)
  await assert.rejects(run('calendar.move', { event: { ...ref, start: '2027-01-16T04:30:00Z' }, start: event.start, end: event.end }), /changed-meanwhile/)
  assert.equal(ok('calendar.move', { event: ref, start: event.end, end: event.start }), false)
  assert.equal(ok('calendar.move', { event: ref, start: '2027-01-15T10:00:00', end: event.end }), false, 'a time without a zone is unclear')
  assert.deepEqual(did, [])
})

test('names in the contacts can come from strangers, so they count as outside words', async () => {
  const reg = new ToolRegistry(googleTools({ ...door, contacts: { search: async () => ({ contacts: [{ name: 'Rao', email: 'rao@x.test', phone: null }] }) } } as unknown as GoogleDoor, db))
  const find = reg.find('contacts', 'search')!
  const got = await find.run(find.args.parse({ words: 'Rao' }), ctx)
  assert.equal(got.outsideText, true)
  assert.match(JSON.stringify(got.result), /rao@x\.test/)
})

test('free times: Indian hours, gaps between meetings, and people who cannot be seen are named', async () => {
  const day = { from: '2027-01-15T00:00:00+05:30', to: '2027-01-16T00:00:00+05:30', minutes: 60, dayStart: 9.5, dayEnd: 18 }
  const busy = [{ start: '2027-01-15T05:30:00Z', end: '2027-01-15T06:30:00Z' }, { start: '2027-01-15T06:00:00Z', end: '2027-01-15T08:30:00Z' }, { start: '2027-01-15T09:00:00Z', end: '2027-01-15T12:00:00Z' }]
  assert.deepEqual(freeSlots(busy, day), ['2027-01-15T09:30:00+05:30 to 2027-01-15T11:00:00+05:30'])
  assert.deepEqual(freeSlots([], day), ['2027-01-15T09:30:00+05:30 to 2027-01-15T18:00:00+05:30'])
  assert.deepEqual(freeSlots([{ start: '2027-01-14T00:00:00Z', end: '2027-01-17T00:00:00Z' }], day), [])
  assert.deepEqual(freeSlots([], { ...day, from: '2027-01-15T17:30:00+05:30' }), [], 'half an hour is not an hour')
  assert.equal(freeSlots([], { ...day, to: '2027-03-01T00:00:00+05:30' }).length, 20)
  const r = await run('calendar.free', { from: day.from, to: day.to, people: ['b@x.test'], minutes: 60, dayStart: 9.5, dayEnd: 18 })
  assert.deepEqual((r.result as { unseen: string[] }).unseen, ['b@x.test'])
})

test('every action that can ask has plain words, and every coworker’s tools exist', () => {
  const none = {} as never
  const all = [...googleTools(door, db), ...folderTools({ db }), ...autodeskTools(none, db), ...forgeTools(none, db), ...pcTools({ db, sender: none }), ...fileTools({ db, office: none }), ...appTools(none, windowActions(none)), ...undoTools(none), ...computerTools(none), ...dayTools(none), ...mailWatchTools(none), ...codeTools({ db, box: none, has: [] }), ...tableTools(none), ...libraryTools(db), ...boardTools(db), ...registerTools({ db, office: none }), ...oneDriveTools({ drive: none, graph: none, db, office: none }),
    ...watchTools({ watches: none, schedules: none, db, forgeHosts: [], eyes: { opener: none, manners: none, folder: async () => ({ files: [], more: false }), mail: async () => [] } })]
  const asks = all.flatMap((t) => Object.entries(t.actions).filter(([, a]) => ['C', 'S', 'X'].includes((a as { risk: string }).risk)).map(([n]) => [t.id, n] as const))
  assert.deepEqual(asks.filter(([t, a]) => actionName(t, a).includes('(')), [])
  const names = new Set(all.flatMap((t) => [`${t.id}.*`, ...Object.keys(t.actions).map((a) => `${t.id}.${a}`)]))
  const elsewhere = /^(web|forms|page|math|team|mail|memory|knowledge|skills|pictures|schedules|coworkers|added|plan|results|person|social|sources|research|review|standing|site|recipe)\./
  assert.deepEqual(COWORKERS.flatMap((c) => c.tools).filter((n) => !names.has(n) && !elsewhere.test(n)), [])
})

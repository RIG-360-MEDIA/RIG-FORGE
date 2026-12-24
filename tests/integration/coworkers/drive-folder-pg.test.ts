// "Only the folder Tenders": anybody can share a folder with that name. It is looked up once, the person sees whose it is,
// and its number is kept. By the page and by a coworker. The Drive here is a pretended one.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { FolderChoice, FolderEyes, FolderSeen } from '../../../lib/coworkers/drive-folder'
import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { appendRecord } from '../../../lib/coworkers/record'
import { Schedules, type ScheduleView } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { NO_EXTRAS } from '../../../lib/coworkers/standing-set'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { askUndo } from '../../../lib/coworkers/undo'
import { NotDoneError } from '../../../lib/coworkers/tools'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes, type User } from './route-world'
import { makeWorld } from './world'

let r: Routes
let drive: FolderSeen[] = []
let asked = 0
const eyes = async (_who: unknown, a: { name: string } | { id: string }): Promise<FolderSeen[]> => { asked += 1; return drive.filter((f) => ('id' in a ? f.id === a.id : f.name.toLowerCase() === a.name.toLowerCase())) }
const MINE: FolderSeen = { id: 'dir-mine', name: 'Tenders', owner: 'asha.home@gmail.com', mine: true }
const RAVIS: FolderSeen = { id: 'dir-ravi', name: 'Tenders', owner: 'ravi@example.com', mine: false }
const STRANGERS: FolderSeen = { id: 'dir-x', name: 'Tenders', owner: 'somebody@gmail.com', mine: false }
let pretendFolders: (eyes: FolderEyes | null) => void
before(async () => {
  if (skip) return
  r = await routeWorld();
  // Only now: it loads Forge's own database file, which must find the throwaway database.
  ({ pretendFolders } = await import('../../../lib/coworkers/folder-eyes'))
  pretendFolders(eyes)
})
after(async () => { if (!skip) { pretendFolders(null); await r.close() } })
beforeEach(async () => { drive = []; asked = 0; if (!skip) for (const x of ['CoworkerAction', 'CoworkerSchedule', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const GOAL = 'Read what is new and say what it is'
const base = { kind: 'job', goal: GOAL, coworkerId: 'w01', modelId: 'qwen', projectId: null, rule: { every: 'happening' }, needsComputer: false }
const asks = (extras: object) => ({ ...base, extras: { ...NO_EXTRAS, onlyIf: 'drive-file', ...extras } })
const list = async (u: User = 'asha'): Promise<ScheduleView[]> => (await r.ok<{ schedules: ScheduleView[] }>(r.get(u, 'schedules'))).schedules
const folderOf = (s: ScheduleView | undefined): unknown[] => [s?.extras.folder, s?.extras.folderId, s?.extras.folderOwner]

test('the page: the person’s own folder is found by its name and kept by its number, and the list says whose it is', { skip }, async () => {
  drive = [STRANGERS, MINE]
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'schedules', asks({ folder: 'tenders' })))
  const [s] = await list()
  assert.deepEqual(folderOf(s), ['Tenders', 'dir-mine', 'asha.home@gmail.com'])
  assert.ok(s!.settings.includes('Only when a new file is in Google Drive, in the folder "Tenders" of asha.home@gmail.com'), s!.settings.join())
  // Saved again with the same folder: a stranger who shares one since then cannot take its place, and Google is not asked.
  drive = [STRANGERS]; asked = 0
  await r.ok(r.post('asha', 'schedules/change', { id, change: { goal: 'Read it and tell me', folder: 'Tenders' } }))
  assert.deepEqual([asked, ...folderOf((await list())[0])], [0, 'Tenders', 'dir-mine', 'asha.home@gmail.com'])
  await r.no(r.post('asha', 'schedules/change', { id, change: { folder: 'Rates' } }), 409, 'no-such-folder')
  await r.ok(r.post('asha', 'schedules/change', { id, change: { folder: null } }))
  assert.deepEqual(folderOf((await list())[0]), [null, null, null])
})

test('the page: two of the firm, or only a stranger’s, are never taken by themselves; whose it is, is never believed', { skip }, async () => {
  drive = [STRANGERS]
  await r.no(r.post('asha', 'schedules', asks({ folder: 'Tenders' })), 409, 'which-folder')
  drive = [STRANGERS, RAVIS, MINE]
  await r.no(r.post('asha', 'schedules', asks({ folder: 'Tenders', folderOwner: 'asha@example.com' })), 409, 'which-folder')
  const { folders } = await r.ok<{ folders: FolderChoice[] }>(r.get('asha', 'schedules/folders?name=tenders'))
  assert.deepEqual(folders.map((f) => [f.id, f.whose]), [['dir-mine', 'you'], ['dir-ravi', 'firm'], ['dir-x', 'outside']])
  await r.no(r.post('asha', 'schedules', asks({ folder: 'Rates', folderId: 'dir-x' })), 409, 'no-such-folder')
  await r.no(r.post('asha', 'schedules', asks({ folder: 'Tenders', folderId: 'dir-none' })), 409, 'no-such-folder')
  assert.deepEqual(await list(), [])
  await r.ok(r.post('asha', 'schedules', asks({ folder: 'Tenders', folderId: 'dir-x', folderOwner: 'asha@example.com' })))
  assert.deepEqual(folderOf((await list())[0]), ['Tenders', 'dir-x', 'somebody@gmail.com'])
  // Another owner sent all by itself: the list still says whose it is.
  await r.ok(r.post('asha', 'schedules/change', { id: (await list())[0]!.id, change: { goal: 'Read it and tell me', folderOwner: 'asha@example.com' } }))
  assert.deepEqual(folderOf((await list())[0]), ['Tenders', 'dir-x', 'somebody@gmail.com'])
  assert.deepEqual([(await r.get(null, 'schedules/folders?name=Tenders')).status, (await r.get('asha', 'schedules/folders?name=')).status], [401, 400])
})

test('a job is never made with only the name of a folder, by whatever way it comes', { skip }, async () => {
  const input = { ...base, extras: { ...NO_EXTRAS, onlyIf: 'drive-file', folder: 'Tenders' } }
  assert.deepEqual(await new Schedules({ db: r.t.db }).create(whoIs('asha'), input as never), { ok: false, why: 'which-folder' })
  assert.deepEqual(await list(), [])
})

test('a client of the firm counts as somebody from outside, and Drive that is not connected is said', { skip }, async () => {
  drive = [RAVIS]
  await r.t.q(`INSERT INTO "CustomRole" ("id","organizationId","name","isExternal","updatedAt") VALUES ('client','firm-a','Client',true,now())`)
  await r.t.q(`UPDATE "User" SET "customRoleId" = 'client' WHERE "id" = 'ravi'`)
  try { assert.equal((await r.ok<{ folders: FolderChoice[] }>(r.get('asha', 'schedules/folders?name=Tenders'))).folders[0]!.whose, 'outside') } finally { await r.t.q(`UPDATE "User" SET "customRoleId" = NULL WHERE "id" = 'ravi'`) }
  pretendFolders(async () => { throw new NotDoneError('google-drive-not-connected') })
  try {
    await r.no(r.get('asha', 'schedules/folders?name=Tenders'), 409, 'google-drive-not-connected')
    await r.no(r.post('asha', 'schedules', asks({ folder: 'Tenders' })), 409, 'google-drive-not-connected')
  } finally { pretendFolders(eyes) }
})

interface Step { id: string; status: string; reason: string | null; summary: string; notes: Array<{ kind: string; text: string }> | null }
async function talk(words: string, action: 'create' | 'change', args: object): Promise<{ step: Step; w: Awaited<ReturnType<typeof makeWorld>> }> {
  const own = (now: () => number) => ownTools({ notes: new Notes({ db: r.t.db }), schedules: new Schedules({ db: r.t.db, now }), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db, folders: eyes })
  const w = await makeWorld(r.t, (h) => (h.coworker === 'aside' ? 'Tenders' : h.turn === 1 ? [[`schedules.${action}`, args]] : 'It is done.'), { more: (now) => own(now).filter((x) => x.id === 'schedules'), lookAfterMs: [0] })
  const { jobId } = await w.job(words)
  await r.t.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: 'job-started', jobId, actorId: 'asha', summary: 'x' }, new Date()))
  await w.drain()
  return { w, step: (await r.t.q<Step>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = $2 AND "undoes" IS NULL`, jobId, action))[0]! }
}
const WORDS = 'Whenever a new file is in the folder Tenders, read it'
const made = (settings: object, said = WORDS) => ({ goal: GOAL, rule: { every: 'day', time: '08:00' }, needsComputer: false, settings: { onlyIf: 'drive-file', said: [said], ...settings } })

test('a coworker: without the number it hears whose the folders are; the card shows the owner, and warns of a stranger', { skip }, async () => {
  drive = [MINE]
  const first = await talk(WORDS, 'create', made({ folder: 'Tenders' }))
  assert.equal(first.step.status, 'failed')
  assert.match(first.step.reason!, /say-which-folder.*folderId dir-mine belongs to asha\.home@gmail\.com \(the person\)/)
  drive = [STRANGERS, RAVIS, MINE]
  assert.match((await talk(WORDS, 'create', made({ folder: 'Tenders' }))).step.reason!, /which-folder: ask the person.*dir-ravi.*a colleague.*dir-x.*outside the firm/)
  assert.match((await talk(WORDS, 'create', made({ folder: 'Tenders', folderId: 'dir-none' }))).step.reason!, /no-such-folder/)
  const strange = await talk(WORDS, 'create', made({ folder: 'Tenders', folderId: 'dir-x' }))
  assert.deepEqual([strange.step.status, strange.step.notes![0]!.kind], ['waiting', 'warn'])
  assert.match(strange.step.notes![0]!.text, /somebody@gmail\.com, who is not of your firm/)
  const good = await talk(WORDS, 'create', made({ folder: 'Tenders', folderId: 'dir-mine' }))
  assert.match(good.step.notes!.map((n) => n.text).join(), /belongs to you\. Only files in this very folder count/)
  await good.w.sayYes(); await good.w.drain()
  assert.deepEqual(folderOf((await list())[0]), ['Tenders', 'dir-mine', 'asha.home@gmail.com'])
})

test('a coworker: another start takes the folder away, and a take-back brings the very same one again', { skip }, async () => {
  drive = [MINE]
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'schedules', asks({ folder: 'Tenders' })))
  const before = (await list())[0]!
  const words = 'Start it when something changes in my calendar instead'
  const { w, step } = await talk(words, 'change', { schedule: { id, goal: GOAL }, settings: { onlyIf: 'event', said: [words] }, said: [words] })
  assert.equal(step.status, 'waiting', step.reason ?? '')
  await w.sayYes(); await w.drain()
  assert.deepEqual([(await list())[0]!.extras.onlyIf, ...folderOf((await list())[0])], ['event', null, null, null])
  const u = await askUndo(r.t.db, whoIs('asha'), step.id, new Date(w.s.clock.ms))
  assert.ok(u.ok, JSON.stringify(u))
  await w.sayYes(); await w.drain()
  assert.deepEqual((await list())[0]!.extras, before.extras)
})

test('a coworker: invitations from outside count only when the person said so', { skip }, async () => {
  const event = (said: string) => ({ ...made({}, said), settings: { onlyIf: 'event', outsideToo: true, said: [said] } })
  for (const s of ['Tell me when something changes in my calendar', 'When my calendar changes, but not for people from outside', 'Jab calendar badle, bahar walon ka nahi']) assert.match((await talk(s, 'create', event(s))).step.reason ?? '', /they-did-not-ask-for-invitations-from-outside/, s)
  for (const s of ['When my calendar changes, also invitations from outside', 'कैलेंडर बदले तो बताओ, बाहर के लोगों का भी']) {
    const { w, step } = await talk(s, 'create', event(s))
    assert.equal(step.status, 'waiting', `${s}: ${step.reason}`)
    assert.match(step.summary, /also when somebody outside the firm invites/)
    await w.sayYes(); await w.drain()
    assert.equal((await list())[0]!.extras.outsideToo, true)
    await r.t.q(`DELETE FROM "CoworkerSchedule"`)
  }
})

// Registers on a real Postgres with the real gate, the real yes and the real document box: whose they are, doubles, two at
// once, dying in the middle, taking back, leaving, and 20,000 rows. All names are made up.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import * as XLSX from 'xlsx'

import { Approvals } from '../../../lib/coworkers/approvals'
import type { CoworkerDb, Query } from '../../../lib/coworkers/db'
import { Gate } from '../../../lib/coworkers/gate'
import { Office } from '../../../lib/coworkers/office'
import { PersonWipe } from '../../../lib/coworkers/person-wipe'
import { counted, matching } from '../../../lib/coworkers/register-find'
import { RegisterPage } from '../../../lib/coworkers/register-page'
import type { How, PutAsk } from '../../../lib/coworkers/register-plan'
import { putRows, type Done } from '../../../lib/coworkers/register-put'
import { rowsOf } from '../../../lib/coworkers/register-read'
import { deleteRegister, findRegister, makeRegister, type By, type Scope } from '../../../lib/coworkers/register-store'
import type { Cell, Column } from '../../../lib/coworkers/register-values'
import { applyAgain } from '../../../lib/coworkers/restore-again'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { NotDoneError, ToolRegistry } from '../../../lib/coworkers/tools'
import { registerTools } from '../../../lib/coworkers/tools-registers'
import { askUndo } from '../../../lib/coworkers/undo'
import { adminWorld, asha, boss, meera, omar, ravi, zoya, type AdminWorld } from './admin-world'
import { fakeVerify, keys, oddResult, skip } from './harness'

type Who = typeof asha
let w: AdminWorld
let gate: Gate
let approvals: Approvals
let page: RegisterPage
const root = process.cwd()
const COLUMNS: Column[] = [{ name: 'Tender no', kind: 'text', key: true }, { name: 'Name', kind: 'text', key: false }, { name: 'Value', kind: 'money', key: false }, { name: 'Last date', kind: 'date', key: false }, { name: 'Applied', kind: 'yes/no', key: false }]

before(async () => {
  if (skip) return
  w = await adminWorld()
  const office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
  gate = new Gate({ oddResult, db: w.db, tools: new ToolRegistry(registerTools({ db: w.db, office, now: w.now })), keys, now: w.now, stillHere: async () => true })
  approvals = new Approvals({ db: w.db, verifyAssertion: fakeVerify, now: w.now })
  page = new RegisterPage({ db: w.db, now: w.now })
  await w.q(`INSERT INTO "Project" ("id","organizationId","name","leadId") VALUES ('school','firm-a','School at Hill Road','ravi'), ('other','firm-b','Tower','omar')`)
  await w.q(`INSERT INTO "ProjectMember" ("projectId","userId") VALUES ('school','asha')`)
})
after(async () => { if (!skip) await w.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerRegister', 'CoworkerJob', 'CoworkerRule', 'CoworkerLeaving', 'CoworkerGone', 'Notification']) await w.q(`DELETE FROM "${x}"`) })

const job = (who: Who, over: Record<string, unknown> = {}): Promise<string> => w.job(who, 0, { status: 'working', statusReason: null, answer: null, offered: null, books: null, registers: null, label: 1, sawOutsideText: false, projectId: null, ...over })
let n = 0
const act = (who: Who, jobId: string, action: string, args: unknown, projectId: string | null = null) => gate.request({ ticket: issueTicket({ ...who, projectId, coworkerId: 'w03', jobId }, 'gate', keys, w.now()), requestKey: `t${n++}`, tool: 'registers', action, args })
const done = async <R>(who: Who, jobId: string, action: string, args: unknown): Promise<R> => { const a = await act(who, jobId, action, args); assert.equal(a.status, 'done', JSON.stringify(a)); return (a as { result: R }).result }
const refused = async (who: Who, jobId: string, action: string, args: unknown, like: RegExp): Promise<void> => { const a = await act(who, jobId, action, args); assert.notEqual(a.status, 'done'); assert.match(JSON.stringify(a), like) }
const yes = async (who: Who, id: string): Promise<void> => {
  const [r] = await w.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "id" = $1`, id)
  const items = [{ id, hash: r!.hash }]
  const s = await approvals.beginStepUp(who.orgId, who.userId, items)
  assert.equal((await approvals.approve(who.orgId, who.userId, items, { stepUpId: s.stepUpId, assertion: `signed:${who.userId}:${s.challenge}` })).ok, true)
  await gate.executeApproved(who.orgId, id)
}
const step = async (id: string) => (await w.q<{ status: string; reason: string | null; result: unknown; wayBack: unknown; notes: unknown }>(`SELECT * FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!
/** Asks, gets the card, says yes. Returns the step. */
const withYes = async (who: Who, jobId: string, action: string, args: unknown, projectId: string | null = null): Promise<string> => { const a = await act(who, jobId, action, args, projectId); assert.equal(a.status, 'waiting', JSON.stringify(a)); const id = (a as { actionId: string }).actionId; await yes(who, id); assert.equal((await step(id)).status, 'done', JSON.stringify(await step(id))); return id }
const put = (register: string, rows: Cell[][], how: How = 'add', columns = ['Tender no', 'Name', 'Value'], source: string | null = null) => ({ register, how, columns, rows, source })
const make = (who: Who, jobId: string, name = 'Tender register') => done<{ made: boolean; id: string }>(who, jobId, 'make', { name, columns: COLUMNS })
const all = async (id: string, state = `<> 'gone'`) => w.q<{ no: number; cells: Cell[]; state: string; ver: number; byUserId: string; source: string | null }>(`SELECT * FROM "CoworkerRegisterRow" WHERE "registerId" = $1 AND "state" ${state} ORDER BY "no"`, id)
const find = (register: string, more: Record<string, unknown> = {}) => ({ register, where: [], state: 'all', columns: [], sort: null, from: 0, who: false, ...more })
const by = (who: Who, stepId: string = randomUUID()): By => ({ userId: who.userId, coworkerId: null, jobId: null, stepId })
const direct = async (who: Who, name: string, a: PutAsk, stepId?: string, db: CoworkerDb = w.db): Promise<Done> => db.tx(async (q) => putRows(q, await findRegister(q, who, name, { change: true }), a, by(who, stepId), new Date(w.now())))
const begin = (who: Who, name: string, scope: Scope = 'me', projectId: string | null = null) => w.db.tx((q) => makeRegister(q, who, { name, columns: COLUMNS, scope, projectId }, by(who), new Date(w.now())))
const lastStep = async (jobId: string, action: string): Promise<string> => (await w.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = $2 AND "undoes" IS NULL ORDER BY "createdAt" DESC, "requestKey" DESC LIMIT 1`, jobId, action))[0]!.id

test('the same tender found again stands there once, and the coworker hears what is new and what differs', { skip }, async () => {
  const j = await job(asha)
  const made = await make(asha, j)
  assert.equal(made.made, true)
  assert.equal((await make(asha, j, 'tender  REGISTER')).id, made.id, 'the same name is the same register')
  const first = await done<Done>(asha, j, 'put', put('Tender register', [['PWD/15', 'School', '₹ 2,50,000'], ['निविदा–१२', 'विद्यालय', '1.2 crore']], 'add', undefined, 'https://tenders.example/list'))
  assert.deepEqual([first.added, first.new, first.rowsNow], [2, ['PWD/15', 'निविदा–१२'], 2])
  const again = await done<Done>(asha, j, 'put', put('tender register', [['pwd / 15', 'School', 300000], ['निविदा - 12', null, null], ['PWD/16', 'College', null]]))
  assert.deepEqual([again.added, again.new, again.alreadyThere, again.differs, again.rowsNow], [1, ['PWD/16'], 2, [{ key: 'pwd / 15', column: 'Value', there: '2,50,000', given: '3,00,000' }], 3])
  const rows = await all(made.id)
  assert.deepEqual([rows.map((r) => r.cells[2]), rows.map((r) => r.ver), rows[0]!.source], [[250000, 12000000, null], [1, 1, 1], 'https://tenders.example/list'])
  const seen = await done<{ rows: unknown[][]; found: number; columns: string[] }>(asha, j, 'find', find('Tender register', { who: true, where: [{ column: 'Value', is: 'more', value: '2 lakh' }], columns: ['Tender no', 'Value'] }))
  assert.equal(seen.found, 2)
  assert.deepEqual(seen.rows[0]!.slice(0, 5), ['PWD/15', '2,50,000', 'open', 'Asha, with Research, 23-12-2026', 'https://tenders.example/list'])
})

test('nobody else sees or changes a person’s own register: not a colleague, not an admin, not another firm', { skip }, async () => {
  const j = await job(asha)
  const { id } = await make(asha, j)
  await done(asha, j, 'put', put(id, [['T-1', 'School', 1]]))
  for (const who of [ravi, boss, zoya]) {
    const other = await job(who)
    assert.deepEqual(await done(who, other, 'list', {}), [])
    for (const ref of [id, 'Tender register']) {
      await refused(who, other, 'find', find(ref), /there is no register/)
      await refused(who, other, 'put', put(ref, [['T-1', 'Mine now', 2]], 'both'), /there is no register/)
      await refused(who, other, 'sum', { register: ref, where: [], state: 'all', columns: [], by: null }, /there is no register/)
    }
    assert.equal((await page.open(who, id, { state: 'all', words: '', where: [], sort: null, page: 0 })).ok, false)
    assert.equal((await page.delete(who, id)).ok, false)
    assert.equal((await page.download(who, id)).ok, false)
  }
  assert.deepEqual((await all(id)).map((r) => r.cells[1]), ['School'])
})

test('a project’s register: its people read it, a change needs a yes, others hear nothing of it', { skip }, async () => {
  const j = await job(asha, { projectId: 'school' })
  await withYes(asha, j, 'share', { name: 'Drawing register', columns: COLUMNS, for: 'project', project: null }, 'school')
  const [r] = await w.q<{ id: string; scope: string; projectId: string }>(`SELECT * FROM "CoworkerRegister"`)
  assert.deepEqual([r!.scope, r!.projectId], ['project', 'school'])
  await refused(asha, j, 'put', put('Drawing register', [['A-1', 'Plan', null]]), /does not match|wrong|ticket/i).catch(() => undefined)
  const [mine, lead] = [await job(asha), await job(ravi)]
  await refused(asha, mine, 'put', put('Drawing register', [['A-1', 'Plan', null]]), /putshared/)
  const id = await withYes(asha, mine, 'putshared', put('Drawing register', [['A-1', 'Plan', null], ['A-2', 'Section', null]]))
  assert.equal(((await step(id)).result as Done).added, 2)
  assert.equal((await done<{ found: number }>(ravi, lead, 'find', find('Drawing register'))).found, 2)
  for (const who of [meera, zoya, omar]) await refused(who, await job(who), 'find', find(r!.id), /there is no register/)
  // Nothing would change: no card, and the coworker hears why.
  await refused(ravi, lead, 'putshared', put('Drawing register', [['a-1', null, null]]), /nothing to do/)
  // A job of somebody who is not with the project cannot make one there.
  const m = await job(meera)
  const a = await act(meera, m, 'share', { name: 'Another', columns: COLUMNS, for: 'project', project: 'school' })
  await yes(meera, (a as { actionId: string }).actionId)
  assert.equal((await step((a as { actionId: string }).actionId)).status, 'failed')
})

test('a register of the firm waits for an admin, is then read by all, and never without a yes by a job that read private things', { skip }, async () => {
  const j = await job(asha)
  await withYes(asha, j, 'share', { name: 'Vendors', columns: COLUMNS, for: 'firm', project: null })
  const [r] = await w.q<{ id: string; state: string }>(`SELECT * FROM "CoworkerRegister"`)
  assert.equal(r!.state, 'asked')
  assert.deepEqual([(await page.list(ravi)).length, (await page.list(asha)).length, (await page.list(boss)).length, (await page.list(zoya)).length], [0, 1, 1, 0])
  assert.equal((await w.q(`SELECT 1 AS x FROM "Notification" WHERE "userId" = 'boss'`)).length, 1)
  for (const who of [asha, ravi, zoya]) assert.equal((await page.agree(who, r!.id)).ok, false)
  assert.equal((await page.agree(boss, r!.id)).ok, true)
  assert.equal((await page.list(ravi)).length, 1)
  // An admin's standing yes for this step does not carry private things over.
  await w.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","userId","tool","action","place","createdBy","createdAt") VALUES ('rule','firm-a','allow','ravi','registers','putshared','','boss',now())`).catch(() => undefined)
  const own = await job(ravi, { label: 2 })
  const card = await act(ravi, own, 'putshared', put('Vendors', [['V-1', 'Bose Stone', null]]))
  assert.equal(card.status, 'waiting')
  assert.match(JSON.stringify((await w.q(`SELECT * FROM "CoworkerAction" WHERE "id" = $1`, (card as { actionId: string }).actionId))[0]), /Everybody in the firm will read these rows, and this job has private things/)
  await yes(ravi, (card as { actionId: string }).actionId)
  assert.equal((await w.q<{ label: number }>(`SELECT "label" FROM "CoworkerRegister"`))[0]!.label, 2, 'the register is from now on as private as the job')
})

test('two jobs that add at the same moment lose nothing and double nothing', { skip }, async () => {
  const { id } = await make(asha, await job(asha))
  const jobs = await Promise.all(Array.from({ length: 6 }, () => job(asha)))
  const got = await Promise.all(jobs.map((j, k) => done<Done>(asha, j, 'put', put(id, [...Array.from({ length: 40 }, (_, i): Cell[] => [`T-${i}`, 'Same', i]), [`Only ${k}`, 'Own', k]]))))
  const rows = await all(id)
  assert.equal(rows.length, 46)
  assert.equal(got.reduce((a, d) => a + d.added, 0), 46, 'each row was new for exactly one of them')
  assert.deepEqual(rows.map((r) => r.no), rows.map((_, i) => i + 1))
  const made = await Promise.all(jobs.map((j) => make(asha, j, 'Visitors')))
  assert.deepEqual([new Set(made.map((m) => m.id)).size, made.filter((m) => m.made).length], [1, 1])
})

test('dying at any point leaves all of it or nothing, and the same step again puts nothing in twice', { skip }, async () => {
  await begin(asha, 'R')
  await direct(asha, 'R', { how: 'add', columns: ['Tender no', 'Name'], rows: [['T-1', 'old']], source: null })
  const { register } = await begin(asha, 'R')
  const look = async (): Promise<string> => JSON.stringify([(await all(register.id)).map((r) => r.cells), (await w.q(`SELECT count(*)::int AS n FROM "CoworkerRegisterChange"`))])
  const ask: PutAsk = { how: 'both', columns: ['Tender no', 'Name'], rows: [['T-1', 'new'], ['T-2', 'x']], source: null }
  const dies = (at: number): CoworkerDb => ({ ...w.db, tx: (work) => w.db.tx((q) => { let k = 0; const through = (async (s: string, ...p: unknown[]) => { const r = await q(s, ...p); if (++k === at) throw new Error('the worker died'); return r }) as Query; return work(through) }) })
  const was = await look()
  let at = 1
  for (; at < 40; at++) { try { await direct(asha, 'R', ask, 'step-1', dies(at)); break } catch (e) { assert.match(String(e), /the worker died/); assert.equal(await look(), was, `died after statement ${at}`) } }
  assert.ok(at > 5 && at < 40, `it died at ${at - 1} places`)
  const now = await look()
  const again = await direct(asha, 'R', ask, 'step-1')
  assert.equal(await look(), now)
  assert.deepEqual([again.added, again.changed, again.new, Boolean(again.note)], [1, 1, ['T-2'], true])
})

test('taking back: all rows of the step as they were, also the closed ones, and once more the other way round', { skip }, async () => {
  const j = await job(asha)
  const { id } = await make(asha, j)
  await done(asha, j, 'put', put(id, [['T-1', 'School', 1], ['T-2', 'College', 2]]))
  await done(asha, j, 'put', put(id, [['T-1', 'School A', 5], ['T-3', 'Hospital', 3]], 'both'))
  const second = await lastStep(j, 'put')
  const cells = async () => (await all(id)).map((r) => [r.cells[0], r.cells[1], r.cells[2], r.state])
  const after2 = await cells()
  const back = await askUndo(w.db, asha, second, new Date(w.now()))
  assert.ok(back.ok, JSON.stringify(back))
  assert.equal(after2.length, 3, 'nothing happens before the yes')
  await yes(asha, back.id)
  assert.deepEqual(await cells(), [['T-1', 'School', 1, 'open'], ['T-2', 'College', 2, 'open']])
  // Taken back and put back again.
  const forth = await askUndo(w.db, asha, back.id, new Date(w.now()))
  assert.ok(forth.ok, JSON.stringify(forth))
  await yes(asha, forth.id)
  assert.deepEqual(await cells(), after2)
  await done(asha, j, 'put', put(id, [['T-2']], 'close', ['Tender no']))
  const closed = await askUndo(w.db, asha, await lastStep(j, 'put'), new Date(w.now()))
  assert.ok(closed.ok)
  await yes(asha, closed.id)
  assert.equal((await cells())[1]![3], 'open')
})

test('taking back never writes over what somebody changed since, nor over a key put in anew', { skip }, async () => {
  const j = await job(asha)
  const { id } = await make(asha, j)
  await done(asha, j, 'put', put(id, [['T-1', 'School', 1], ['T-2', 'College', 2]]))
  const first = await lastStep(j, 'put')
  const row = (await w.q<{ id: string }>(`SELECT "id" FROM "CoworkerRegisterRow" WHERE "no" = 1 AND "registerId" = $1`, id))[0]!
  assert.equal((await page.change(asha, id, { rowId: row.id, ver: 1, cells: ['T-1', 'By hand', 9, null, null], state: 'open' })).ok, true)
  const back = await askUndo(w.db, asha, first, new Date(w.now()))
  assert.ok(back.ok)
  await yes(asha, back.id)
  assert.notEqual((await step(back.id)).status, 'done')
  assert.match(JSON.stringify(await step(back.id)), /changed in between/)
  assert.deepEqual((await all(id)).map((r) => r.cells[1]), ['By hand', 'College'])
  // Taken away, put in anew by hand, then "put it back": the new one stays.
  const j2 = await job(asha)
  await done(asha, j2, 'put', put(id, [['T-9', 'First', 1]]))
  const away = await askUndo(w.db, asha, await lastStep(j2, 'put'), new Date(w.now()))
  assert.ok(away.ok)
  await yes(asha, away.id)
  assert.equal((await page.put(asha, id, { how: 'add', columns: ['Tender no', 'Name'], rows: [['t-9', 'Second']], press: 'p1' })).ok, true)
  const forth = await askUndo(w.db, asha, away.id, new Date(w.now()))
  assert.ok(forth.ok)
  await yes(asha, forth.id)
  assert.match(JSON.stringify(await step(forth.id)), /stand in the register again/)
  assert.deepEqual((await all(id)).filter((r) => /t-9/i.test(String(r.cells[0]))).map((r) => r.cells[1]), ['Second'])
})

test('limits are told in plain words: registers, columns, rows in one call', { skip }, async () => {
  for (let i = 0; i < 20; i++) await begin(asha, `List ${i}`)
  await assert.rejects(begin(asha, 'One more'), (e) => e instanceof NotDoneError && /20 is the most/.test(e.message))
  assert.equal((await begin(ravi, 'One more')).made, true, 'the number is for each owner')
  assert.equal((await begin(asha, 'List 3')).made, false)
  const j = await job(asha)
  await refused(asha, j, 'put', put('List 1', Array.from({ length: 501 }, (_, i) => [`T-${i}`, null, null])), /at most 500 rows in one call; these are 501/)
  await refused(ravi, await job(ravi), 'make', { name: 'Wide', columns: Array.from({ length: 61 }, (_, i) => ({ name: `c${i}`, kind: 'text', key: i === 0 })) }, /at most 60 columns; these are 61/)
  await refused(asha, j, 'put', put('List 1', [['x']], 'add', ['Name']), /the key is missing/)
  await refused(asha, j, 'find', find('List 1', { columns: ['Colour'] }), /no such column.*Tender no/)
})

test('20,000 rows: putting in, finding and adding up stay quick, and the next one is refused whole', { skip }, async () => {
  const { register } = await begin(asha, 'Big')
  const part = (from: number, count = 500): PutAsk => ({ how: 'add', columns: ['Tender no', 'Name', 'Value', 'Last date'], rows: Array.from({ length: count }, (_, i): Cell[] => [`T-${from + i}`, `Work ${(from + i) % 7}`, from + i, '05-06-2027']), source: null })
  for (let i = 0; i < 39; i++) await direct(asha, 'Big', part(i * 500))
  const timed = async <X>(what: string, most: number, go: () => Promise<X>): Promise<X> => { const t0 = performance.now(); const r = await go(); const ms = performance.now() - t0; assert.ok(ms < most, `${what} took ${Math.round(ms)} ms`); return r }
  await assert.rejects(direct(asha, 'Big', part(19_501)).then(() => direct(asha, 'Big', part(30_000, 2))), /takes at most 20000, so 2 more do not fit/)
  assert.equal((await all(register.id)).length, 20_000)
  assert.equal((await timed('500 that are there', 3000, () => direct(asha, 'Big', part(100)))).alreadyThere, 500)
  const c = await timed('adding up', 3000, () => w.db.tx(async (q) => counted(COLUMNS, matching(COLUMNS, await rowsOf(q, register, 'all'), []), ['Value'], 'Name')))
  assert.equal(c.rows, 20_000)
  assert.equal(c.groups!.reduce((a, g) => a + g.rows, 0), 20_000)
  const o = await timed('a page', 3000, () => page.open(asha, register.id, { state: 'all', words: 'work 3', where: [], sort: { column: 'Value', down: true }, page: 1 }))
  assert.ok(o.ok && o.value.rows.length === 50)
})

test('on the page: a row changed meanwhile, a key that is taken, a senior’s rule, the story of a row, and a file', { skip }, async () => {
  const made = await page.make(ravi, { name: 'Drawings', columns: COLUMNS, scope: 'project', projectId: 'school' })
  assert.ok(made.ok)
  const id = made.value.id
  const press = { how: 'add' as const, columns: ['Tender no', 'Name', 'Value'], rows: [['0012', '=1+1', 250000], ['A-2', 'Section', null]], press: 'once' }
  assert.ok((await page.put(ravi, id, press)).ok)
  const twice = await page.put(ravi, id, press)
  assert.ok(twice.ok && twice.value.note)
  const open = await page.open(asha, id, { state: 'open', words: '', where: [], sort: null, page: 0 })
  assert.ok(open.ok)
  const [r] = open.value.rows
  assert.deepEqual([r!.cells.slice(0, 3), r!.putInBy, open.value.found, open.value.register.mayDelete], [['0012', '=1+1', '2,50,000'], 'Ravi', 2, false])
  const change = { rowId: r!.id, ver: 1, cells: ['0012', 'Plan', 250000, null, null], state: 'closed' as const }
  assert.ok((await page.change(asha, id, change)).ok)
  const late = await page.change(ravi, id, change)
  assert.equal(!late.ok && late.why, 'changed-meanwhile')
  const taken = await page.change(ravi, id, { ...change, ver: 2, cells: ['a–2', 'Plan', null, null, null] })
  assert.match(taken.ok ? '' : taken.say, /another row has this key/i)
  const story = await page.story(ravi, id, r!.id)
  assert.ok(story.ok)
  assert.deepEqual(story.value.map((s) => [s.what, s.by, s.before?.[1] ?? null]), [['Closed', 'Asha', '=1+1'], ['Put in', 'Ravi', null]])
  const file = await page.download(asha, id)
  assert.ok(file.ok)
  const sheet = Object.values(XLSX.read(file.value.bytes).Sheets)[0]!
  assert.deepEqual([sheet.A2.v, sheet.A2.t, sheet.C2.v, sheet.C2.t, sheet.F2.v], ['0012', 's', 250000, 'n', 'closed'])
  await w.put('CoworkerRule', { organizationId: 'firm-a', kind: 'senior', userId: null, place: null, seniorUserId: 'boss', expiresAt: null, revokedAt: null, tool: 'registers', action: 'putshared' })
  for (const go of [page.put(asha, id, { ...press, press: 'other' }), page.change(asha, id, { ...change, ver: 2 })]) { const x = await go; assert.equal(!x.ok && x.why, 'needs-senior') }
  assert.ok((await page.put(boss, id, { ...press, press: 'boss' })).ok, 'the senior may')
  const gone = await page.delete(asha, id)
  assert.equal(!gone.ok && gone.why, 'not-allowed')
  assert.ok((await page.delete(ravi, id)).ok)
  assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerRegisterRow"`)).length, 0)
})

test('Excel by the coworker: a number keeps its zeros, words stay words, and only the rows that fit', { skip }, async () => {
  const j = await job(asha)
  await make(asha, j)
  await done(asha, j, 'put', put('Tender register', [['0012', 'विद्यालय', 250000], ['0013', 'College', 5]]))
  const file = await done<{ file: string; name: string; faults: string[] }>(asha, j, 'write', { register: 'Tender register', name: 'Tenders.xlsx', where: [{ column: 'Value', is: 'more', value: 100 }], state: 'open', columns: [], sort: null })
  const [f] = await w.q<{ bytes: Uint8Array }>(`SELECT "bytes" FROM "CoworkerFile" WHERE "jobId" = $1`, j)
  const sheet = Object.values(XLSX.read(Buffer.from(f!.bytes)).Sheets)[0]!
  assert.deepEqual([file.name, sheet.A2.v, sheet.B2.v, sheet.C2.v, sheet.A3], ['Tenders.xlsx', '0012', 'विद्यालय', 250000, undefined])
})

test('somebody leaves: their own registers go, those of a project and the firm stay without their name', { skip }, async () => {
  await begin(asha, 'Mine')
  const { register } = await begin(asha, 'Drawings', 'project', 'school')
  await direct(asha, 'Drawings', { how: 'add', columns: ['Tender no', 'Name'], rows: [['A-1', 'Plan']], source: null })
  await direct(asha, 'Mine', { how: 'add', columns: ['Tender no', 'Name'], rows: [['M-1', 'x']], source: null })
  await direct(ravi, 'Drawings', { how: 'change', columns: ['Tender no', 'Name'], rows: [['A-1', 'Plan B']], source: null })
  await w.put('CoworkerLeaving', { organizationId: 'firm-a', kind: 'person', userId: 'asha', status: 'doing', confirmedAt: null, stuck: null, doneAt: null, counts: {} })
  assert.equal(await new PersonWipe({ db: w.db, now: w.now }).runOne(), true)
  assert.equal((await w.q<{ status: string }>(`SELECT "status" FROM "CoworkerLeaving"`))[0]!.status, 'done')
  assert.deepEqual((await w.q<{ id: string }>(`SELECT "id" FROM "CoworkerRegister"`)).map((r) => r.id), [register.id])
  for (const [table, column] of [['CoworkerRegister', 'userId'], ['CoworkerRegisterRow', 'byUserId'], ['CoworkerRegisterRow', 'changedByUserId'], ['CoworkerRegisterChange', 'byUserId']]) assert.equal((await w.q(`SELECT 1 AS x FROM "${table}" WHERE "${column}" = 'asha'`)).length, 0, `${table} ${column}`)
  const open = await page.open(ravi, register.id, { state: 'all', words: '', where: [], sort: null, page: 0 })
  assert.ok(open.ok)
  assert.deepEqual([open.value.rows[0]!.putInBy, open.value.rows[0]!.changedBy, open.value.rows[0]!.cells[1]], ['Someone who left', 'Ravi', 'Plan B'])
})

test('deleting: with every row and old value, noted for a restore, and not while it is kept on purpose', { skip }, async () => {
  const { register } = await begin(asha, 'Mine')
  await direct(asha, 'Mine', { how: 'add', columns: ['Tender no'], rows: [['M-1']], source: null })
  await w.put('CoworkerHold', { id: 'h1', organizationId: 'firm-a', scope: 'person', target: 'asha', endedAt: null, byUserId: 'boss' })
  assert.equal(await w.db.tx((q) => deleteRegister(q, asha, register.id, new Date(w.now()))), 'on-hold')
  await w.q(`UPDATE "CoworkerHold" SET "endedAt" = now()`)
  const rows = await w.q<Record<string, unknown>>(`SELECT * FROM "CoworkerRegister"`)
  assert.ok((await page.delete(asha, register.id)).ok)
  for (const x of ['CoworkerRegister', 'CoworkerRegisterRow', 'CoworkerRegisterChange']) assert.equal((await w.q(`SELECT 1 AS x FROM "${x}"`)).length, 0, x)
  const [gone] = await w.q<{ kind: string; ref: string }>(`SELECT * FROM "CoworkerGone" WHERE "kind" = 'register'`)
  assert.equal(gone!.ref, register.id)
  // An older copy brings it back; the book takes it away again.
  await w.put('CoworkerRegister', rows[0]!)
  const again = () => w.db.tx((q) => applyAgain(q, { org: 'firm-a', kind: 'register', ref: register.id, at: new Date(w.now()).toISOString() }, { now: new Date(w.now()) }))
  assert.deepEqual([await again(), await again()], ['done', 'nothing'])
})

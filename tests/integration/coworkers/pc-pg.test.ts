// The person's PC with the real link, gate, yes, runner and database: every change can be taken back and only when the file
// is still the same one; several computers; a locked PC; work that takes longer than one answer.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { chooseComputer, howFar, jobComputers } from '../../../lib/coworkers/computers'
import { Desk } from '../../../lib/coworkers/desk'
import { keep } from '../../../lib/coworkers/files'
import { openedHere } from '../../../lib/coworkers/pc-over'
import { computerTools } from '../../../lib/coworkers/tools-computers'
import { folderLook, pcTools } from '../../../lib/coworkers/tools-pc'
import { undoTools } from '../../../lib/coworkers/tools-undo'
import { askUndo } from '../../../lib/coworkers/undo'
import { FakePc, lines } from './fake-pc'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const on: FakePc[] = []
afterEach(async () => { for (const pc of on.splice(0)) await pc.stop() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const MIN = 60_000
type Row = { id: string; tool: string; action: string; status: string; reason: string | null; result: unknown; wayBack: { tool: string; action: string; args: unknown; summary: string } | null; undoes: string | null; summary: string; args: unknown; risk: string }

async function world(script: Script, pcs: ReadonlyArray<{ name: string; kind?: 'chrome' | 'windows'; who?: { orgId: string; userId: string } }> = [{ name: 'Office PC' }]) {
  for (const table of ['CoworkerCommand', 'CoworkerJobComputer', 'CoworkerComputer', 'CoworkerRule']) await t.q(`DELETE FROM "${table}"`)
  const clock = { now: () => 0 }
  const l = lines(t, () => clock.now())
  const w = await makeWorld(t, (h) => (h.coworker === 'aside' ? 'A short title' : script(h)), { lookAfterMs: [0, MIN, 10 * MIN], more: (now) => { clock.now = now; return [...pcTools({ db: t.db, sender: l.sender, now }), ...undoTools({ db: t.db, sender: l.sender, now }), ...computerTools({ db: t.db, now })] } })
  const all: FakePc[] = []
  for (const p of pcs) { const pc = await new FakePc(l.link, p.name, p.kind).connect(p.who ?? asha); pc.start(); on.push(pc); all.push(pc) }
  const rows = (jobId: string) => t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY (regexp_match("requestKey", '^t(\\d+)c'))[1]::int NULLS LAST, "createdAt"`, jobId)
  /** Runs until nothing waits for a yes any more. */
  const through = async () => { for (let i = 0; i < 10; i++) { await w.drain(); if ((await w.waiting()).length === 0) return; await w.sayYes() } throw new Error('never ended') }
  /** What the worker does between two jobs. */
  const round = async () => { await w.gate.lookAgain(); await w.gate.sweep('firm-a'); await w.main.wakeLost('firm-a') }
  const undo = async (id: string) => { w.s.clock.ms += 1000; const a = await askUndo(t.db, asha, id, new Date(w.s.clock.ms)); await w.sayYes(); return a }
  const fail = async (id: string) => (await t.q<Row>(`SELECT * FROM "CoworkerAction" WHERE "undoes" = $1`, id))[0]!
  return { w, link: l.link, sender: l.sender, pc: all[0]!, pcs: all, rows, through, round, undo, fail }
}
/** This job had the file open before: only then may it be written over. */
const opened = (jobId: string, file: string) => t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt") VALUES ($1,'firm-a',$2,'before','pc','get','R',$3::jsonb,repeat('0',64),'Bring in','done',now())`, randomUUID(), jobId, JSON.stringify({ path: file }))
/** The script: these calls one after the other, then the last words. */
const steps = (calls: () => Array<[string, unknown]>, end = 'Ready.'): Script => (h) => { const c = calls()[h.turn - 1]; return c ? [c] : end }
const W = (n: string): string => `C:\\Work\\${n}`

test('each kind of change is taken back with one press, and the PC is just as it was', { skip }, async () => {
  let file = ''
  const calls: { now: [string, unknown] } = { now: ['pc.list', { folder: 'C:\\Work' }] }
  const { w, pc, rows, through, undo } = await world((h) => (h.turn === 1 ? [calls.now] : 'Ready.'))
  pc.put(W('a.txt'), 'one'); pc.put(W('b.txt'), 'two'); pc.put(W('bill.txt'), 'old bill')
  const before_ = pc.all()
  const cases: Array<[string, () => unknown, string]> = [
    // A chain: b goes away first, then a takes its name. It only comes apart backwards.
    ['move', () => ({ files: [{ from: W('b.txt'), to: W('c.txt'), seen: pc.seen(W('b.txt')) }, { from: W('a.txt'), to: W('b.txt'), seen: pc.seen(W('a.txt')) }] }), 'pc.move'],
    ['copy', () => ({ files: [{ from: W('a.txt'), to: W('a2.txt'), seen: pc.seen(W('a.txt')) }] }), 'pc.bin'],
    ['save', () => ({ file, name: 'bill.txt', path: W('bill new.txt') }), 'pc.bin'],
    ['replace', () => ({ file, name: 'bill.txt', path: W('bill.txt'), seen: pc.seen(W('bill.txt')) }), 'undo.back'],
    ['folder', () => ({ path: W('2026') }), 'undo.back'],
  ]
  for (const [action, args, way] of cases) {
    const { jobId } = await w.job()
    const k = await keep(t.db, { ...asha, jobId, actionId: randomUUID() }, 'coworker', 'bill.txt', Buffer.from('new bill'))
    assert.ok(k.ok)
    file = k.file.id
    calls.now = [`pc.${action}`, args()]
    if (action === 'replace') await opened(jobId, W('bill.txt'))
    await through()
    const [done] = await rows(jobId)
    assert.equal(done!.status, 'done', `${action}: ${done!.reason}`)
    assert.notDeepEqual(pc.all(), before_, `${action} changed something`)
    assert.equal(`${done!.wayBack?.tool}.${done!.wayBack?.action}`, way)
    assert.ok((await undo(done!.id)).ok)
    assert.deepEqual(pc.all(), before_, `${action} is taken back`)
  }
  assert.deepEqual(pc.bin, [W('a2.txt'), W('bill new.txt')], 'only what was new went to the Windows bin')
  assert.deepEqual(w.faults, [], 'every way back says how the change left things')
  assert.equal(pc.heard.find((h) => h.what === 'pc.move')?.by, 'Research', 'the PC can say who is working there')
})

test('a file somebody changed since is never touched by an undo', { skip }, async () => {
  let file = ''
  let now: [string, unknown] = ['pc.list', { folder: 'C:\\Work' }]
  const { w, pc, rows, through, undo, fail } = await world((h) => (h.turn === 1 ? [now] : 'Ready.'))
  pc.put(W('a.txt'), 'one')
  const cases: Array<[string, () => unknown, string, string]> = [
    ['move', () => ({ files: [{ from: W('a.txt'), to: W('b.txt'), seen: pc.seen(W('a.txt')) }] }), W('b.txt'), 'changed-since'],
    // Somebody put another file in the old place meanwhile.
    ['move', () => ({ files: [{ from: W('b.txt'), to: W('b9.txt'), seen: pc.seen(W('b.txt')) }] }), W('b.txt'), 'changed-since'],
    ['copy', () => ({ files: [{ from: W('b.txt'), to: W('c.txt'), seen: pc.seen(W('b.txt')) }] }), W('c.txt'), 'changed-since'],
    ['save', () => ({ file, name: 'bill.txt', path: W('d.txt') }), W('d.txt'), 'changed-since'],
    ['replace', () => ({ file, name: 'bill.txt', path: W('b.txt'), seen: pc.seen(W('b.txt')) }), W('b.txt'), 'changed-since'],
    ['folder', () => ({ path: W('2026') }), W('2026\\note.txt'), 'folder-not-empty'],
  ]
  for (const [action, args, touched, why] of cases) {
    const { jobId } = await w.job()
    const k = await keep(t.db, { ...asha, jobId, actionId: randomUUID() }, 'coworker', 'bill.txt', Buffer.from('new bill'))
    assert.ok(k.ok)
    file = k.file.id
    now = [`pc.${action}`, args()]
    if (action === 'replace') await opened(jobId, W('b.txt'))
    await through()
    const [done] = await rows(jobId)
    pc.put(touched, 'the person worked on this')
    const mine = pc.all()
    const heard = pc.heard.length
    await undo(done!.id)
    assert.deepEqual(pc.all(), mine, `${action}: the work of the person stays`)
    const u = await fail(done!.id)
    assert.deepEqual([u.status, u.reason], ['failed', why], action)
    // The person reads what is different now, and the PC was not even asked to change something.
    if (why === 'changed-since') { assert.ok(JSON.stringify(u.result).includes(JSON.stringify(touched).slice(1, -1)), JSON.stringify(u.result)); assert.ok(!pc.heard.slice(heard).some((h) => ['pc.move', 'pc.bin', 'pc.back'].includes(h.what)), action) }
    assert.deepEqual(w.faults, [])
  }
})

test('a no holds also when the file was changed meanwhile; after a move that was done, a changed file is a new question', { skip }, async () => {
  const calls: Array<Array<[string, unknown]>> = []
  const { w, pc, rows } = await world((h) => calls[h.turn - 1] ?? 'Ready.')
  const move = (seen: string): Array<[string, unknown]> => [['pc.move', { files: [{ from: W('a.txt'), to: W('b.txt'), seen }] }]]
  calls.push(move(pc.put(W('a.txt'), 'one')), move('9-9'))
  const no = await w.job()
  await w.drain()
  const [card] = await w.waiting()
  assert.ok((await w.approvals.reject('firm-a', 'asha', card!.id)).ok)
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  await w.drain()
  assert.deepEqual((await rows(no.jobId)).map((r) => r.status).sort(), ['refused', 'rejected'])
  assert.ok(pc.files.has(W('a.txt')))

  calls.length = 0
  calls.push(move(pc.seen(W('a.txt'))))
  const yes = await w.job()
  await w.drain(); await w.sayYes()
  assert.deepEqual((await rows(yes.jobId)).map((r) => r.status), ['done'])
  // The person takes that one away and puts a new one in the first place.
  pc.files.delete(W('b.txt'))
  calls.push(move(pc.put(W('a.txt'), 'a new one')))
  await w.drain()
  assert.deepEqual((await new Desk({ db: t.db, now: () => w.s.clock.ms }).waiting(asha)).map((c) => c.repeat), [false])
  await w.sayYes()
  assert.equal(pc.files.get(W('b.txt'))?.data, 'a new one')
  assert.deepEqual(w.faults, [])
})

test('when only a part of a list was done, there is no "Undo" for the whole, but undo.list still knows the part', { skip }, async () => {
  let args: unknown
  let found: unknown
  const { w, pc, rows, through } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : h.turn === 2 ? [['undo.list', { path: null }]] : ((found = h.last), 'Ready.')))
  pc.put(W('a.txt'), 'one'); pc.put(W('b.txt'), 'two'); pc.put(W('taken.txt'), 'x')
  args = { files: [{ from: W('a.txt'), to: W('taken.txt'), seen: pc.seen(W('a.txt')) }, { from: W('b.txt'), to: W('c.txt'), seen: pc.seen(W('b.txt')) }] }
  const { jobId } = await w.job()
  await through()
  const [move, list] = await rows(jobId)
  assert.deepEqual([move!.status, move!.wayBack], ['done', null])
  assert.deepEqual((list!.result as { back: unknown }).back, [{ how: 'move', path: W('c.txt'), to: W('b.txt'), copy: null, seen: pc.seen(W('c.txt')) }])
  assert.match(String(found), /c\.txt/)
})

test('what was taken back with the button is not offered again, and neither is the taking back', { skip }, async () => {
  const calls: Array<[string, unknown]> = []
  const { w, pc, rows, through, undo } = await world((h) => (calls[h.turn - 1] ? [calls[h.turn - 1]!] : 'Ready.'))
  calls.push(['pc.move', { files: [{ from: W('a.txt'), to: W('b.txt'), seen: pc.put(W('a.txt'), 'one') }] }])
  const { jobId } = await w.job()
  await through()
  assert.ok((await undo((await rows(jobId))[0]!.id)).ok)
  assert.ok(pc.files.has(W('a.txt')))
  calls.push(['undo.list', { path: null }], ['undo.list', { path: null }], ['undo.list', { path: null }])
  await say(t.db, asha, jobId, 'What can still be put back?', new Date(w.s.clock.ms))
  await through()
  const list = (await rows(jobId)).filter((r) => r.action === 'list')
  assert.ok(list.length > 0)
  assert.deepEqual((list[0]!.result as { back: unknown[] }).back, [])
})

test('"put everything back": one look, one yes; what the person changed stays and is named; a second time there is nothing left', { skip }, async () => {
  let file = ''
  let pcOf: FakePc
  type Found = { back: Array<{ how: string; path: string }>; cannot: Array<{ what: string; why: string }>; old: Array<{ path: string; copy: string; seen: string }> }
  let last: Row[] = []
  let j = ''
  const { w, pc, rows, through } = await world(async (h) => {
    const back = async (): Promise<Found> => { last = await rows(j); return last.filter((r) => r.action === 'list' && r.tool === 'undo').at(-1)!.result as Found }
    const all: Array<() => unknown> = [
      () => [['pc.folder', { path: W('2026') }]],
      () => [['pc.move', { files: [{ from: W('a.txt'), to: W('2026\\a.txt'), seen: pcOf.seen(W('a.txt')) }, { from: W('b.txt'), to: W('2026\\b.txt'), seen: pcOf.seen(W('b.txt')) }] }]],
      () => [['pc.replace', { file, name: 'bill.txt', path: W('bill.txt'), seen: pcOf.seen(W('bill.txt')) }]],
      () => [['pc.replace', { file, name: 'bill.txt', path: W('bill.txt'), seen: pcOf.seen(W('bill.txt')) }]],
      () => [['pc.save', { file, name: 'bill.txt', path: W('2026\\new.txt') }]],
      () => [['pc.bin', { files: [{ path: W('junk.txt'), seen: pcOf.seen(W('junk.txt')) }] }]],
      () => { pcOf.put(W('2026\\b.txt'), 'changed by the person'); return [['undo.list', { path: null }]] },
      async () => [['undo.back', { files: (await back()).back }]],
      () => [['undo.list', { path: null }]],
      () => [['undo.list', { path: W('bill.txt') }]],
      () => 'All is back.',
    ]
    return (await (all[h.turn - 1] ?? all.at(-1)!)()) as never
  })
  pcOf = pc
  pc.put(W('a.txt'), 'one'); pc.put(W('b.txt'), 'two'); pc.put(W('bill.txt'), 'first bill'); pc.put(W('junk.txt'), 'junk')
  const was = pc.all()
  const { jobId } = await w.job()
  j = jobId
  await opened(jobId, W('bill.txt'))
  const k = await keep(t.db, { ...asha, jobId, actionId: randomUUID() }, 'coworker', 'bill.txt', Buffer.from('new bill'))
  assert.ok(k.ok)
  file = k.file.id
  await through()
  const r = await rows(jobId)
  assert.equal((await w.row(jobId)).answer, 'All is back.', JSON.stringify([await w.row(jobId), r.map((x) => [x.tool, x.action, x.status, x.reason])]))
  const lists = r.filter((x) => x.tool === 'undo' && x.action === 'list').map((x) => x.result as Found)
  assert.deepEqual(lists[0]!.back.map((b) => [b.how, b.path]), [['bin', W('2026\\new.txt')], ['old-version', W('bill.txt')], ['old-version', W('bill.txt')], ['move', W('2026\\a.txt')], ['folder', W('2026')]])
  assert.deepEqual(lists[0]!.cannot.map((c) => c.what).sort(), [W('2026\\b.txt'), W('junk.txt')].sort())
  const yes = r.filter((x) => x.action === 'back')
  assert.equal(yes.length, 1)
  assert.equal(yes[0]!.risk, 'X')
  assert.deepEqual((yes[0]!.result as { notDone: unknown[] }).notDone, [{ number: 5, why: 'folder-not-empty' }], 'the folder still holds the work of the person')
  const now = pc.all()
  assert.equal(now[W('a.txt')], was[W('a.txt')])
  assert.equal(now[W('bill.txt')], was[W('bill.txt')], 'the very first one, with its old date')
  assert.match(now[W('2026\\b.txt')]!, /changed by the person/)
  assert.deepEqual(lists[1]!.back.filter((b) => b.how !== 'folder'), [], 'nothing is put back twice')
  assert.equal(lists[2]!.old.length, 4, 'also what stood there before going back is kept')
})

test('an old version comes back in another job, days later, and only while the file is as it was looked at', { skip }, async () => {
  let args: unknown = { path: W('bill.txt') }
  let call = 'undo.list'
  const { w, pc, rows, through } = await world((h) => (h.turn === 1 ? [[call, args]] : 'Ready.'))
  pc.put(W('bill.txt'), 'right one')
  const first = pc.all()[W('bill.txt')]
  const { jobId } = await w.job()
  pc.copies.set('c'.repeat(32), { path: W('bill.txt'), file: { ...pc.files.get(W('bill.txt'))! } })
  pc.put(W('bill.txt'), 'wrong one')
  await through()
  const [o] = ((await rows(jobId))[0]!.result as { old: Array<{ path: string; copy: string; seen: string }> }).old
  assert.equal(o!.seen, pc.seen(W('bill.txt')), 'how it stands now, not how it was')
  call = 'undo.back'; args = { files: [{ how: 'old-version', path: o!.path, copy: o!.copy, to: null, seen: o!.seen }] }
  pc.put(W('bill.txt'), 'the person is writing')
  const two = await w.job()
  await through()
  assert.deepEqual([(await rows(two.jobId))[0]!.status, (await rows(two.jobId))[0]!.reason], ['failed', 'file-changed'])
  assert.match(pc.all()[W('bill.txt')]!, /the person is writing/)
  args = { files: [{ how: 'old-version', path: o!.path, copy: o!.copy, to: null, seen: pc.seen(W('bill.txt')) }] }
  const three = await w.job()
  await through()
  assert.equal((await rows(three.jobId))[0]!.status, 'done')
  assert.equal(pc.all()[W('bill.txt')], first)
})

test('writing over a file whose answer got lost: Forge looks, and says yes only when it holds the new words', { skip }, async () => {
  let args: unknown
  const { w, pc, rows, through } = await world((h) => (h.turn === 1 ? [['pc.replace', args]] : 'Ready.'))
  pc.put(W('bill.txt'), 'old bill')
  pc.loses = 'pc.replace'
  const { jobId } = await w.job()
  const k = await keep(t.db, { ...asha, jobId, actionId: randomUUID() }, 'coworker', 'bill.txt', Buffer.from('new bill'))
  assert.ok(k.ok)
  args = { file: k.file.id, name: 'bill.txt', path: W('bill.txt'), seen: pc.seen(W('bill.txt')) }
  await opened(jobId, W('bill.txt'))
  await w.drain(); await w.sayYes()
  assert.match(pc.files.get(W('bill.txt'))!.data, /new bill/)
  assert.deepEqual([(await rows(jobId))[0]!.status, (await rows(jobId))[0]!.reason], ['done', 'looked-again'])
  await through()
})

const forty = (pc: FakePc) => ({ files: Array.from({ length: 40 }, (_, i) => { const p = W(`d${i}.txt`); return { from: p, to: W(`e${i}.txt`), seen: pc.put(p, `drawing ${i}`) } }) })

test('long work: the job sleeps, the page hears how far it is, and the end wakes the job, also over a new link', { skip }, async () => {
  let args: unknown
  const { w, pc, rows, round, undo } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : /"done":40/.test(h.all) ? 'All 40 are moved.' : 'Something is odd.'))
  args = forty(pc)
  const was = pc.all()
  pc.longFrom = 20
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes(); await w.drain()
  const [a] = await rows(jobId)
  assert.equal(a!.status, 'running')
  assert.equal((await w.row(jobId)).status, 'waiting')
  await pc.far(12)
  assert.deepEqual(await t.db.tx((q) => howFar(q, asha, jobId)), [{ actionId: a!.id, done: 12, of: 40 }])
  assert.deepEqual(await t.db.tx((q) => howFar(q, { orgId: 'firm-a', userId: 'ben' }, jobId)), [], 'nobody else hears it')
  const seen = await t.db.tx((q) => jobComputers(q, asha, jobId, Date.now()))
  assert.deepEqual([seen!.work, seen!.computers.filter((c) => c.here).length], [[{ actionId: a!.id, done: 12, of: 40 }], 1])
  for (const who of [{ orgId: 'firm-a', userId: 'ben' }, { orgId: 'firm-b', userId: 'asha' }]) assert.equal(await t.db.tx((q) => jobComputers(q, who, jobId, Date.now())), null)
  // Far longer than any tool may take. As long as the PC tells, nothing is given up.
  for (let i = 0; i < 4; i++) { w.s.clock.ms += 8 * MIN; await pc.far(20 + i); await round(); await w.drain() }
  assert.equal((await rows(jobId))[0]!.status, 'running')
  assert.equal((await w.row(jobId)).status, 'waiting')
  await pc.hello()
  await pc.goOn()
  await round(); await w.drain()
  const [b] = await rows(jobId)
  assert.deepEqual([b!.status, (b!.result as { done: number }).done], ['done', 40])
  assert.equal((await w.row(jobId)).answer, 'All 40 are moved.')
  assert.equal(pc.heard.filter((h) => h.what === 'pc.move').length, 1, 'never asked twice')
  assert.ok((await undo(a!.id)).ok)
  await pc.goOn(); await round()
  assert.deepEqual(pc.all(), was, 'also long work is taken back')
})

test('long work that goes quiet becomes "not sure"; when the end is told after all, that counts', { skip }, async () => {
  let args: unknown
  const { w, pc, rows, round } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : 'I said what I know.'))
  args = forty(pc)
  pc.longFrom = 20
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes()
  await pc.stop() // the PC goes off
  w.s.clock.ms += 9 * MIN; await round()
  assert.equal((await rows(jobId))[0]!.status, 'running', 'nine minutes of silence are not the end')
  w.s.clock.ms += 2 * MIN; await round()
  assert.equal((await rows(jobId))[0]!.status, 'unsure')
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'done', 'the job does not wait for ever')
  await pc.hello(); await pc.goOn()
  await round()
  const [a] = await rows(jobId)
  assert.deepEqual([a!.status, a!.reason], ['done', 'looked-again'])
})

test('the helper was closed in the middle: that is said, and Forge looks which ones were done', { skip }, async () => {
  let args: { files: Array<{ from: string; to: string; seen: string }> }
  const { w, pc, rows, round } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : 'Ready.'))
  args = forty(pc)
  pc.longFrom = 20
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes()
  // Ten were moved before it was closed.
  for (const f of args.files.slice(0, 10)) { pc.files.set(f.to, pc.files.get(f.from)!); pc.files.delete(f.from) }
  await pc.cutOff()
  await round()
  assert.equal((await rows(jobId))[0]!.status, 'unsure')
  for (const m of [1, 11]) { w.s.clock.ms += m * MIN; await pc.poll(); await round() }
  const [a] = await rows(jobId)
  assert.equal(a!.reason, 'looked-again')
  assert.match(JSON.stringify(a!.result), /Done for 10 of 40/)
})

test('the end is never told: after ten minutes of silence Forge looks for itself', { skip }, async () => {
  let args: { files: Array<{ from: string; to: string; seen: string }> }
  const { w, pc, rows, round } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : 'Ready.'))
  args = forty(pc)
  pc.longFrom = 20
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes()
  for (const f of args.files.slice(0, 3)) { pc.files.set(f.to, pc.files.get(f.from)!); pc.files.delete(f.from) }
  pc.forget()
  await pc.hello()
  for (const m of [11, 11, 11, 11]) { w.s.clock.ms += m * MIN; await pc.poll(); await round() }
  const [a] = await rows(jobId)
  assert.equal(a!.reason, 'looked-again')
  assert.match(JSON.stringify(a!.result), /Done for 3 of 40/)
})

test('a PC that says "I have begun" when it was only asked to look is not believed: the answer still counts', { skip }, async () => {
  const { w, pc, rows, through } = await world((h) => (h.turn === 1 ? [['pc.list', { folder: 'C:\\Work' }]] : 'Ready.'))
  pc.put(W('a.txt'), 'one')
  pc.dawdles = true
  const { jobId } = await w.job()
  await through()
  assert.deepEqual(pc.told, [{ kept: false }, { kept: true }])
  assert.equal((await rows(jobId))[0]!.status, 'done')
})

test('putting back got lost, and the file is nowhere: that is not "done"', { skip }, async () => {
  let args: unknown
  const { w, pc, rows } = await world((h) => (h.turn === 1 ? [['undo.back', args]] : 'Ready.'))
  args = { files: [{ how: 'move', path: W('b.txt'), to: W('a.txt'), copy: null, seen: pc.put(W('b.txt'), 'one') }] }
  pc.loses = 'pc.back'
  pc.whenLost = () => { pc.files.delete(W('a.txt')) }
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes()
  assert.notEqual((await rows(jobId))[0]!.status, 'done')
})

test('a computer nobody knows is not chosen, also after a yes', { skip }, async () => {
  const { w, rows, through } = await world((h) => (h.turn === 1 ? [['computers.use', { name: 'Nowhere' }]] : 'Ready.'))
  const { jobId } = await w.job()
  await through()
  const [a] = await rows(jobId)
  assert.deepEqual([a!.status, a!.reason], ['failed', 'no-such-computer'])
})

test('a job stopped in Forge stops the long work at the next file', { skip }, async () => {
  let args: unknown
  const { w, pc, round, rows } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : 'Ready.'))
  args = forty(pc)
  pc.longFrom = 20
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes()
  await pc.far(1)
  assert.equal(pc.told.at(-1)!.stop, undefined)
  assert.equal(await w.main.stop('firm-a', 'asha', jobId), true)
  await pc.far(2)
  assert.equal(pc.told.at(-1)!.stop, true)
  await pc.goOn(); await round()
  const [a] = await rows(jobId)
  assert.deepEqual([a!.status, a!.reason], ['failed', 'stopped-by-person'], 'what the PC says, without a second look')
  assert.ok(pc.files.has(W('d5.txt')), 'the rest stays where it was')
})

test('an admin turns off or closes the tool, or the person: long work on the PC stops at the next file', { skip }, async () => {
  let args: unknown
  const { w, pc, round, rows } = await world((h) => (h.turn === 1 ? [['pc.move', args]] : 'Ready.'))
  args = forty(pc)
  pc.longFrom = 20
  const { jobId } = await w.job()
  await w.drain(); await w.sayYes()
  const hears = async (): Promise<boolean> => { await pc.far(1); return pc.told.at(-1)!.stop === true }
  const off = (org: string, scope: string, target: string) => t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,$2,$3,'boss',now())`, org, scope, target)
  const [{ coworkerId }] = await t.q<{ coworkerId: string }>(`SELECT "coworkerId" FROM "CoworkerJob" WHERE "id" = $1`, jobId) as [{ coworkerId: string }]
  try {
    // Another firm, another tool, another person: no reason to stop.
    await off('firm-b', 'tool', 'pc'); await off('firm-a', 'tool', 'mail'); await off('firm-a', 'person', 'ben')
    assert.equal(await hears(), false)
    for (const [org, scope, target] of [['firm-a', 'tool', 'pc'], ['*', 'tool', 'pc'], ['firm-a', 'person', 'asha'], ['firm-a', 'coworker', coworkerId], ['firm-a', 'all', 'all']] as const) {
      await off(org, scope, target)
      assert.equal(await hears(), true, `${org} ${scope}`)
      await t.q(`DELETE FROM "CoworkerSwitch" WHERE "organizationId" = $1 AND "scope" = $2 AND "target" = $3`, org, scope, target)
      assert.equal(await hears(), false, 'and only because of that')
    }
    await t.q(`INSERT INTO "CoworkerRight" ("id","organizationId","forKind","forId","what","except","byUserId","createdAt") VALUES ('shut','firm-a','person','asha','tools:pc','{}','boss',now())`)
    assert.equal(await hears(), true, 'closed for this person')
  } finally { await t.q(`DELETE FROM "CoworkerSwitch"`); await t.q(`DELETE FROM "CoworkerRight" WHERE "id" = 'shut'`) }
  await pc.goOn(); await round()
  assert.equal((await rows(jobId))[0]!.reason, 'stopped-by-person')
  assert.ok(pc.files.has(W('d5.txt')), 'the rest stays where it was')
})

test('files with keys and passwords stay closed, also when the helper on the PC is an older one', { skip }, async () => {
  let call: [string, unknown] = ['pc.list', { folder: 'C:\\Work' }]
  let told = ''
  const { w, pc, rows } = await world((h) => { if (h.turn === 1) return [call]; told = h.all; return 'Ready.' })
  pc.put(W('.env'), 'KEY=lake'); pc.put(W('id_rsa'), 'lake'); pc.put(W('office.kdbx'), 'lake'); pc.put(W('keynote.pptx'), 'lake'); pc.put(W('key plan.pdf'), 'lake')
  pc.folders.add(W('.ssh')); pc.folders.add(W('Keys of the site'))
  const was = pc.all()
  const go = async (tool: string, args: unknown) => {
    call = [tool, args]
    pc.heard.length = 0
    const { jobId } = await w.job()
    await w.drain()
    return { a: (await rows(jobId))[0]!, cards: (await w.waiting()).length, heard: pc.heard.map((h) => h.what) }
  }
  const names = (r: unknown) => (r as { files: Array<{ path: string }> }).files.map((f) => f.path.slice(8)).sort()
  const list = await go('pc.list', { folder: 'C:\\Work' })
  assert.deepEqual([names(list.a.result), (list.a.result as { folders: string[] }).folders], [['key plan.pdf', 'keynote.pptx'], [W('Keys of the site')]])
  const inside = await go('pc.search', { words: 'lake', inside: { folder: null } })
  assert.deepEqual(names(inside.a.result), ['key plan.pdf', 'keynote.pptx'], 'not one word out of them either')
  const env = { from: W('.env'), to: W('notes.txt'), seen: pc.seen(W('.env')) }
  const plain = { from: W('keynote.pptx'), to: W('talk.pptx'), seen: pc.seen(W('keynote.pptx')) }
  for (const [tool, args] of [
    ['pc.get', { path: W('.env') }], ['pc.get', { path: 'C:/Work/ID_RSA' }], ['pc.list', { folder: W('.ssh') }], ['pc.copy', { files: [plain, env] }], ['pc.move', { files: [env] }], ['pc.move', { files: [{ ...plain, to: W('.env.local') }] }],
    ['pc.bin', { files: [{ path: W('office.kdbx'), seen: pc.seen(W('office.kdbx')) }] }], ['pc.folder', { path: W('.git') }], ['undo.back', { files: [{ how: 'move', path: W('.env'), to: W('b.txt'), copy: null, seen: env.seen }] }], ['undo.list', { path: W('server.pem') }],
  ] as const) {
    const r = await go(tool, args)
    assert.deepEqual([r.a.status, r.a.reason, r.cards, r.heard], ['failed', 'kept-closed', 0, []], `${tool} ${JSON.stringify(args)}`)
    assert.match(told, /Files that hold keys or passwords.*are kept closed/)
  }
  assert.deepEqual(pc.all(), was)
})

test('two computers: Forge does not guess. The person says which, and the job stays there', { skip }, async () => {
  const look: [string, unknown] = ['pc.list', { folder: 'C:\\Work' }]
  const { w, pcs, rows, through } = await world(steps(() => [look, ['computers.list', {}], ['computers.use', { name: 'site laptop' }], look, look]), [{ name: 'Office PC' }, { name: 'Site laptop' }, { name: 'Office PC', who: { orgId: 'firm-a', userId: 'ben' } }, { name: 'Office PC', who: { orgId: 'firm-b', userId: 'asha' } }])
  const { jobId } = await w.job()
  await through()
  const r = await rows(jobId)
  assert.deepEqual([r[0]!.status, r[0]!.reason], ['failed', 'which-computer: "Office PC", "Site laptop"'])
  const seen = (r[1]!.result as { computers: Array<{ name: string; on: boolean; here: boolean; kind: string }> }).computers
  assert.deepEqual(seen.map((c) => c.name).sort(), ['Office PC', 'Site laptop'], 'only their own')
  assert.ok(seen.every((c) => c.on && !c.here && c.kind === 'PC'))
  assert.deepEqual([r[2]!.status, r[2]!.risk], ['done', 'C'], 'with a yes')
  assert.deepEqual([r[3]!.status, r[4]!.status], ['done', 'done'])
  assert.deepEqual(pcs.map((p) => p.heard.length), [0, 2, 0, 0])
  assert.match(w.heard.at(-3)!.all, /computers__use|computers\.use/, 'it is told what to do')
})

test('a watched folder: only the computer it stands on is asked, never another one of theirs', { skip }, async () => {
  const { pcs, sender } = await world(() => 'Ready.', [{ name: 'Office PC' }, { name: 'Site laptop' }, { name: 'Office PC', who: { orgId: 'firm-a', userId: 'ben' } }])
  const [office, laptop, bens] = pcs as [FakePc, FakePc, FakePc]
  laptop.put(W('plan.pdf'), 'x')
  const look = (computer?: string) => folderLook(sender)(asha, 'C:\\Work', AbortSignal.timeout(10_000), computer)
  assert.deepEqual((await look(laptop.computerId)).files.map((f) => f.path), [W('plan.pdf')])
  assert.deepEqual(laptop.heard.map((h) => h.by), ['Forge'], 'no coworker is working there')
  await assert.rejects(look(), /which-computer/, 'it does not guess')
  await assert.rejects(look(bens.computerId), /^NotDoneError: computer-not-connected$|computer-not-connected/)
  laptop.state = 'locked'
  await laptop.poll()
  await assert.rejects(look(laptop.computerId), /pc-is-locked/)
  assert.deepEqual([office.heard.length, bens.heard.length, laptop.heard.length], [0, 0, 1])
})

test('a job that began on one computer never goes on at another by itself', { skip }, async () => {
  const look: [string, unknown] = ['pc.list', { folder: 'C:\\Work' }]
  // Each message of the person: one look, then the answer.
  const { w, link, pcs, rows, through } = await world((h) => (h.turn % 2 === 1 ? [look] : 'Ready.'))
  const again = async (text: string): Promise<void> => { w.s.clock.ms += 1000; assert.ok((await say(t.db, asha, one.jobId, text, new Date(w.s.clock.ms))).ok); await through() }
  const one = await w.job()
  await through()
  assert.equal((await rows(one.jobId))[0]!.status, 'done')
  const laptop = await new FakePc(link, 'Laptop').connect(asha)
  laptop.start(); on.push(laptop)
  await again('Look once more.')
  assert.deepEqual([pcs[0]!.heard.length, laptop.heard.length], [2, 0], 'two are on now, but this job has its own')
  // The office PC goes off.
  await pcs[0]!.stop()
  w.s.clock.ms += 2 * MIN
  await laptop.poll()
  await again('And again.')
  assert.equal((await rows(one.jobId)).at(-1)!.reason, 'computer-not-connected: this job works on "Office PC", which is off. On now: "Laptop"')
  assert.equal(laptop.heard.length, 0)
})

test('choosing: not while a card is open, not somebody else’s, and twenty at once agree', { skip }, async () => {
  const { w, pc, pcs, link } = await world((h) => (h.turn === 1 ? [['pc.folder', { path: W('x') }]] : 'Ready.'), [{ name: 'A' }, { name: 'B' }, { name: 'C', who: { orgId: 'firm-a', userId: 'ben' } }])
  const { jobId } = await w.job()
  await w.drain()
  assert.equal((await w.waiting()).length, 1)
  const choose = (want: { name: string } | { id: string }, who = asha) => t.db.tx((q) => chooseComputer(q, { ...who, jobId }, want, new Date(w.s.clock.ms)))
  assert.deepEqual(await choose({ name: 'B' }), { ok: false, why: 'a-yes-is-still-open' })
  await w.sayYes() // which-computer: nothing is done
  assert.equal(pc.heard.length + pcs[1]!.heard.length, 0)
  assert.deepEqual(await choose({ id: pcs[2]!.computerId }), { ok: false, why: 'no-such-computer' })
  assert.deepEqual(await choose({ name: 'B' }, { orgId: 'firm-a', userId: 'ben' }), { ok: false, why: 'no-such-job' })
  assert.deepEqual(await choose({ name: 'B' }, { orgId: 'firm-b', userId: 'asha' }), { ok: false, why: 'no-such-job' })
  assert.ok((await Promise.all(Array.from({ length: 20 }, (_, i) => choose({ name: i % 2 ? 'A' : ' b ' })))).every((r) => r.ok))
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerJobComputer" WHERE "jobId" = $1`, jobId)).length, 1)
  // Names: never two the same for one person, whatever is typed.
  assert.equal(await link.rename(asha, pcs[1]!.computerId, ' a\u200b '), 'a 2')
  assert.equal(await link.rename(asha, pcs[1]!.computerId, '\u200b '), null)
  assert.equal(await link.rename({ orgId: 'firm-a', userId: 'ben' }, pcs[1]!.computerId, 'Mine'), null)
  assert.equal(await link.rename(asha, pcs[1]!.computerId, 'दफ़्तर का PC'), 'दफ़्तर का PC'.normalize())
  const third = await new FakePc(link, 'A').connect(asha)
  assert.deepEqual((await link.computers(asha)).map((c) => c.name).sort(), ['A', 'दफ़्तर का PC'.normalize(), 'A 2'].sort())
  assert.equal(third.heard.length, 0)
})

test('a locked, asking or paused PC is not sent anything until it is open again', { skip }, async () => {
  const { w, pc, rows, through, link } = await world((h) => (h.turn === 1 ? [['pc.list', { folder: 'C:\\Work' }]] : 'Ready.'))
  await pc.stop()
  for (const [state, why] of [['locked', 'pc-is-locked'], ['permission', 'windows-asks-something'], ['paused', 'paused-by-person']] as const) {
    pc.state = state
    await pc.poll()
    assert.equal((await link.computers(asha))[0]!.state, state)
    const { jobId } = await w.job()
    await through()
    assert.equal((await rows(jobId))[0]!.reason, why)
  }
  assert.equal(pc.heard.length, 0)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerCommand"`)).length, 0, 'nothing waits there to happen later')
  pc.state = 'open'
  await pc.poll(); pc.start()
  const { jobId } = await w.job()
  await through()
  assert.equal((await rows(jobId)).at(-1)!.status, 'done')
})

test('an older helper: what it knows works as before, what is new is refused with a plain reason', { skip }, async () => {
  let args: Array<[string, unknown]> = []
  const { w, pc, rows, through, link } = await world((h) => { const c = args[h.turn - 1]; return c ? [c] : 'Ready.' })
  pc.version = null
  await pc.hello()
  pc.put(W('bill.txt'), 'old')
  const { jobId } = await w.job()
  const k = await keep(t.db, { ...asha, jobId, actionId: randomUUID() }, 'coworker', 'bill.txt', Buffer.from('new bill'))
  assert.ok(k.ok)
  await opened(jobId, W('bill.txt'))
  args = [['pc.save', { file: k.file.id, name: 'bill.txt', path: W('n.txt') }], ['pc.replace', { file: k.file.id, name: 'bill.txt', path: W('bill.txt'), seen: pc.seen(W('bill.txt')) }], ['undo.list', { path: null }]]
  await through()
  const r = await rows(jobId)
  assert.deepEqual([r[0]!.status, r[0]!.wayBack], ['done', null], 'without the exact version there is no safe way back')
  assert.deepEqual([r[1]!.status, r[1]!.reason], ['failed', 'helper-too-old: on "Office PC"'])
  assert.equal(r[2]!.reason, 'helper-too-old: on "Office PC"')
  assert.equal(pc.files.get(W('bill.txt'))!.data, 'old')
  assert.deepEqual((await link.computers(asha)).map((c) => c.old), [true])
})

test('words inside files: places and short parts come, from the allowed folder, and count as outside text', { skip }, async () => {
  let args: Array<[string, unknown]> = []
  const { w, pc, rows, through } = await world((h) => { const c = args[h.turn - 1]; return c ? [c] : 'Ready.' })
  pc.put(W('offer.docx'), 'Offer for the school\nLift: सीमेंट 50 bags\nThank you'); pc.put(W('other.txt'), 'Nothing here')
  const { jobId } = await w.job()
  args = [['pc.search', { words: 'सीमेंट', inside: { folder: null } }], ['pc.search', { words: 'school lift', inside: { folder: 'C:\\Other' } }]]
  await through()
  const r = await rows(jobId)
  assert.deepEqual(r.map((x) => [x.action, x.status, x.risk]), [['search', 'done', 'R'], ['search', 'done', 'R']])
  const found = r[0]!.result as { files: Array<{ path: string; parts: Array<{ place: string; text: string }> }>; notLookedInto: string[] }
  assert.deepEqual(found.files.map((f) => [f.path, f.parts]), [[W('offer.docx'), [{ place: 'line 2', text: 'Lift: सीमेंट 50 bags' }]]])
  assert.deepEqual(found.notLookedInto, ['2 PDF files', '1 files that cannot be opened (a password, in use, or damaged)'])
  assert.deepEqual((r[1]!.result as { files: unknown[] }).files, [])
  const [j] = await t.q<{ label: number; sawOutsideText: boolean }>(`SELECT "label","sawOutsideText" FROM "CoworkerJob" WHERE "id" = $1`, jobId)
  assert.deepEqual(j, { label: 2, sawOutsideText: true })
  assert.deepEqual(pc.heard.map((h) => h.what), ['pc.inside', 'pc.inside'], 'no file is fetched for it')
})

test('words inside files: an older helper says so, and one that sends more than short parts is not believed', { skip }, async () => {
  const { w, pc, rows, through } = await world((h) => (h.turn === 1 ? [['pc.search', { words: 'offer', inside: { folder: null } }]] : 'Ready.'))
  pc.put(W('offer.txt'), 'the offer')
  pc.version = 2; await pc.hello()
  const one = await w.job(); await through()
  assert.deepEqual((await rows(one.jobId)).map((x) => [x.status, x.reason]), [['failed', 'helper-too-old: on "Office PC"']])
  pc.version = 3; await pc.hello()
  for (const more of [{ whole: 'x' }, { parts: [{ place: 'line 1', text: 'x'.repeat(5000) }] }, { parts: Array.from({ length: 9 }, () => ({ place: 'line 1', text: 'x' })) }]) {
    pc.tellsMore = more
    const j = await w.job(); await through()
    assert.deepEqual((await rows(j.jobId)).map((x) => [x.status, x.reason]), [['failed', 'unreadable-answer']], JSON.stringify(more).slice(0, 60))
  }
})

test('a file this job never had open is not written over; the card names what is different in the new one', { skip }, async () => {
  let call: [string, unknown] = ['', {}]
  const { w, pc, rows } = await world((h) => (h.turn === 1 ? [call] : 'Ready.'))
  pc.put(W('Rates.txt'), 'steel 78')
  const start = async (look: boolean): Promise<string> => {
    const { jobId } = await w.job()
    const actionId = randomUUID()
    const k = await keep(t.db, { ...asha, jobId, actionId }, 'coworker', 'Rates.txt', Buffer.from('steel 82'))
    assert.ok(k.ok)
    await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","result","createdAt") VALUES ($1,'firm-a',$2,'made','docs','change','D','{}'::jsonb,repeat('0',64),'Change','done',$3::jsonb,now())`, actionId, jobId, JSON.stringify({ changed: [{ place: 'Rates!B2', was: '78', now: '82' }, { place: 'Rates, new row 9', was: '', now: 'Plaster | 310' }], changedInAll: 14 }))
    if (look) await opened(jobId, 'c:\\work\\RATES.txt')
    call = ['pc.replace', { file: k.file.id, name: 'Rates.txt', path: W('Rates.txt'), seen: pc.seen(W('Rates.txt')) }]
    await w.drain()
    return jobId
  }
  const [blind] = await rows(await start(false))
  assert.equal(blind!.status, 'failed')
  assert.match(blind!.reason ?? '', /never-opened-here/)
  assert.deepEqual([(await w.waiting()).length, pc.files.get(W('Rates.txt'))!.data], [0, 'steel 78'], 'without a look at the old file there is not even a card')

  const jobId = await start(true)
  assert.equal(await t.db.tx((q) => openedHere(q, 'firm-b', jobId, W('Rates.txt'))), false)
  const said = JSON.stringify((await w.waiting())[0])
  for (const line of ['Rates!B2: 78 becomes 82', 'Rates, new row 9: new: Plaster | 310', 'and 12 more places']) assert.ok(said.includes(line), said)
  await w.sayYes()
  await w.drain()
  assert.equal(pc.files.get(W('Rates.txt'))!.data, 'steel 82')
  assert.deepEqual(w.faults, [])
})

// Windows programs a firm lets its coworkers use, on a real Postgres with the real link: only an admin adds one, the PC is
// told of it, and what counts is the list the worker signs into each command.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'

import { programPath, Programs, type FirmProgram } from '../../../lib/coworkers/programs'
import { NotDoneError, type ToolContext } from '../../../lib/coworkers/tools'
import { FakePc, lines } from './fake-pc'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
const [boss, asha, zoya] = [{ orgId: 'firm-a', userId: 'boss' }, { orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-b', userId: 'zoya' }]
const DRAW = { name: 'Draw One', path: 'C:\\Program Files\\Draw\\draw.exe', signer: 'Draw Makers, Inc.', drawn: true }
const programs = (): Programs => new Programs({ db: t.db })
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [w, role] of [[boss, 'ADMIN'], [asha, 'EMPLOYEE'], [zoya, 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, w.userId, w.orgId, `${w.userId}@forge.test`, role)
})
after(async () => { if (!skip) await t.close() })
const ctx = (w: typeof asha): ToolContext => ({ ...w, projectId: null, coworkerId: 'w10', jobId: 'j', actionId: randomUUID(), idempotencyKey: 'x', signal: new AbortController().signal })

test('only a whole path to a program under Program Files; never a browser, a console or a password manager', () => {
  const why = (p: string): string => { const r = programPath(p); return r.ok ? r.path : r.why }
  assert.equal(why(' "C:/Program Files (x86)/Old Tenders/चित्र.exe" '), 'C:\\Program Files (x86)\\Old Tenders\\चित्र.exe')
  for (const p of ['draw.exe', '\\\\server\\share\\draw.exe', 'C:\\Program Files\\Draw\\draw.bat', 'C:\\Program Files\\..\\Users\\x\\draw.exe', 'C:\\Program Files\\Draw\\draw.exe:x.exe', 'C:\\Program Files\\Draw \\draw.exe', 'C:\\Program Files\\\\draw.exe', `C:\\Program Files\\${'a'.repeat(240)}.exe`]) assert.equal(why(p), 'no-program-path', p)
  for (const p of ['C:\\Users\\asha\\draw.exe', 'C:\\PROGRA~1\\Draw\\draw.exe', 'C:\\Program Files.exe', 'C:\\Windows\\System32\\calc.exe']) assert.equal(why(p), 'not-in-program-files', p)
  for (const p of ['Google\\Chrome\\Application\\chrome', 'PowerShell\\7\\pwsh', 'KeePassXC\\KeePassXC', 'Forge\\ForgeHelper']) assert.equal(why(`C:\\Program Files\\${p}.exe`), 'never-a-program', p)
})

test('an admin adds and takes away; everyone of the firm reads it, another firm does not; each change is in the record', { skip }, async () => {
  assert.deepEqual(await programs().add(asha, DRAW), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await programs().add(boss, DRAW), { ok: true, id: 'draw-one' })
  assert.deepEqual(await programs().add(boss, { ...DRAW, name: 'Again', path: DRAW.path.toUpperCase() }), { ok: false, why: 'known-already' })
  assert.deepEqual(await programs().add(boss, { ...DRAW, signer: '  ' }), { ok: false, why: 'empty' })
  assert.deepEqual(await programs().add(boss, { ...DRAW, name: 'Dr\u200baw' }), { ok: false, why: 'hidden-letters' })
  // A name that is one of Forge Helper's own never takes its place.
  assert.deepEqual(await programs().add(boss, { ...DRAW, name: 'Word', path: 'C:\\Program Files\\W\\w.exe', drawn: false }), { ok: true, id: 'word-2' })
  const seen = await programs().list(asha)
  assert.deepEqual([seen.isAdmin, seen.programs.map((p) => [p.id, p.signer, p.drawn, p.by])], [false, [['draw-one', 'Draw Makers, Inc.', true, 'boss'], ['word-2', 'Draw Makers, Inc.', false, 'boss']]])
  assert.deepEqual((await programs().list(zoya)).programs, [])
  assert.deepEqual(await programs().remove(asha, 'word-2'), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await programs().remove(zoya, 'word-2'), { ok: false, why: 'not-found' })
  assert.deepEqual(await programs().remove(boss, 'word-2'), { ok: true })
  const lines_ = await t.q<{ event: string; summary: string }>(`SELECT "event","summary" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' ORDER BY "seq"`)
  assert.deepEqual(lines_.map((l) => l.event), ['program-allowed', 'program-allowed', 'program-taken-away'])
  assert.match(lines_[0]!.summary, /Draw One .*signed by Draw Makers, Inc\., may be pressed/)
})

test('the list goes signed with every command for programs, and is gone from the next one once it is taken away', { skip }, async () => {
  const l = lines(t, Date.now)
  const pc = await new FakePc(l.link).connect(asha)
  pc.start()
  const signed = async (what: string): Promise<FirmProgram[] | undefined> => {
    await assert.rejects(l.sender.send(ctx(asha), 'windows', what, { window: 1 }, false), NotDoneError)
    const [c] = await t.q<{ body: string }>(`SELECT "body" FROM "CoworkerCommand" ORDER BY "createdAt" DESC LIMIT 1`)
    return (JSON.parse(c!.body) as { programs?: FirmProgram[] }).programs
  }
  assert.deepEqual(await signed('apps.picture'), [{ id: 'draw-one', ...DRAW }])
  assert.equal(await signed('pc.unknown'), undefined, 'work on files needs no programs')
  await programs().remove(boss, 'draw-one')
  assert.equal(await signed('apps.picture'), undefined)
  await pc.stop()
})

test('the PC is told what may be ticked; an older helper and a browser are not', { skip }, async () => {
  await programs().add(boss, DRAW)
  const l = lines(t, Date.now)
  const told: unknown[] = []
  const hear = <T extends object>(r: T | null): T | null => { if (r) told.push('programs' in r ? (r as { programs: unknown }).programs : null); return r }
  const [hello, next] = [l.link.hello.bind(l.link), l.link.next.bind(l.link)]
  l.link.hello = async (r) => hear(await hello(r))
  l.link.next = async (r, s, w) => hear(await next(r, s, w))
  const pc = await new FakePc(l.link).connect(asha)
  await pc.poll()
  assert.deepEqual(told.splice(0), [[{ id: 'draw-one', ...DRAW }], [{ id: 'draw-one', ...DRAW }]])
  pc.version = 3
  await pc.hello()
  await pc.poll()
  await (await new FakePc(l.link, 'Chrome', 'chrome').connect(asha)).poll()
  assert.deepEqual(told, [null, null, null, null])
  const other = await new FakePc(l.link).connect(zoya)
  told.length = 0
  await other.poll()
  assert.deepEqual(told, [[]])
})

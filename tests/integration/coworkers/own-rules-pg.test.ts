// A person's own "ask me first" rules, held by the real gate on a real database.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { z } from 'zod'

import { Approvals } from '../../../lib/coworkers/approvals'
import { Gate } from '../../../lib/coworkers/gate'
import { OwnRules } from '../../../lib/coworkers/own-rules'
import { tryOnLast } from '../../../lib/coworkers/rule-trial'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { defineAction, ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import { asha, boss, must, P, ravi, zoya } from './connect-world'
import { fakeVerify, freshDatabase, keys, oddResult, skip, type TestDb } from './harness'

let t: TestDb
let gate: Gate
let rules: OwnRules
let approvals: Approvals
const clock = { ms: Date.parse('2026-12-23T04:00:00Z') }
const now = (): number => (clock.ms += 1000)
const ran: string[] = []
const run = (name: string) => async () => { ran.push(name); return { result: { ok: true }, label: 'work' as const, outsideText: false } }
const files = z.strictObject({ files: z.array(z.strictObject({ from: z.string(), to: z.string() })) })
const TOOLS: ToolDef[] = [
  { id: 'pc', name: 'PC', actions: {
    move: defineAction({ risk: 'C', args: files, summary: (a) => `Move ${a.files[0]!.from}`, place: () => 'any', run: run('move') }),
    get: defineAction({ risk: 'R', args: z.strictObject({ path: z.string() }), summary: (a) => `Bring in ${a.path}`, run: run('get') }),
    bin: defineAction({ risk: 'X', args: z.strictObject({ path: z.string() }), summary: () => 'Bin', run: run('bin') }),
  } },
  { id: 'tasks', name: 'Tasks', actions: { status: defineAction({ risk: 'C', args: z.strictObject({ project: z.string() }), summary: () => 'Mark a task', place: (a) => a.project, run: run('task') }) } },
  { id: 'mail', name: 'Mail', actions: { read: defineAction({ risk: 'R', args: z.strictObject({ id: z.string() }), summary: (a) => `Read ${a.id}`, run: run('mail') }), send: defineAction({ risk: 'S', args: z.strictObject({ id: z.string() }), summary: () => 'Send', refuse: (a) => (a.id === 'bad' ? 'N01' : null), run: run('send') }) } },
]
const move = (from: string, to = 'C:\\Done\\a.pdf') => ({ files: [{ from, to }] })
const job = async (who = asha, projectId: string | null = null) => {
  const jobId = randomUUID()
  const at = new Date(now()).toISOString()
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","projectId","goal","status","createdAt","updatedAt","deadlineAt","maxSteps") VALUES ($1,$2,$3,'forgie',$4,'x','working',$5::timestamptz,$5::timestamptz,$6::timestamptz,1000)`, jobId, who.orgId, who.userId, projectId, at, new Date(clock.ms + 7 * 86_400_000).toISOString())
  return (name: string, args: unknown, requestKey: string = randomUUID()) => { const [tool, action] = name.split('.') as [string, string]; return gate.request({ ticket: issueTicket({ ...who, projectId, jobId, coworkerId: 'forgie' }, 'gate', keys, clock.ms), tool, action, args, requestKey }) }
}
const reason = async (id: string | null) => (await t.q<{ reason: string }>(`SELECT "reason" FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!.reason
/** An admin's standing yes: moving files goes on by itself for this person. */
const standingYes = (userId: string) => t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","userId","place","createdBy","expiresAt") VALUES ($1,'firm-a','allow','pc','move',$2,'any','boss','2027-06-01')`, randomUUID(), userId)
const X = { thing: 'pc-move', place: { kind: 'folder' as const, id: 'X:/' } }

before(async () => {
  if (skip) return
  t = await freshDatabase()
  await t.q(`ALTER TABLE "Project" ADD COLUMN "isActive" boolean DEFAULT true`)
  for (const [id, org, role] of [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive") VALUES ($1,$2,$1,$3,true)`, id, org, role)
  for (const [id, org, lead] of [['p1', 'firm-a', 'asha'], ['p2', 'firm-a', 'boss'], ['p9', 'firm-b', 'zoya']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","leadId") VALUES ($1,$2,$1 || ' tower',$3)`, id, org, lead)
  gate = new Gate({ oddResult, db: t.db, tools: new ToolRegistry(TOOLS), keys, now, stillHere: async () => true })
  approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now })
  rules = new OwnRules({ db: t.db, now })
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (skip) return; ran.length = 0; for (const x of ['CoworkerOwnRule', 'CoworkerRule', 'CoworkerAction', 'CoworkerJob']) await t.q(`DELETE FROM "${x}"`) })

test('"always ask me before moving a file on the X drive": asked there although the admin said yes, and not elsewhere', { skip }, async () => {
  await standingYes('asha')
  const act = await job()
  assert.equal((await act('pc.move', move('X:\\a.pdf'))).status, 'done')
  must(await rules.add(asha, X))
  const asked = await act('pc.move', move('X:\\b.pdf'))
  assert.deepEqual([asked.status, await reason(asked.actionId)], ['waiting', 'own-rule'])
  assert.equal((await act('pc.move', move('C:\\c.pdf', 'x:/new/c.pdf'))).status, 'waiting', 'onto the drive counts too')
  assert.equal((await act('pc.move', move('C:\\d.pdf'))).status, 'done')
  assert.deepEqual(ran, ['move', 'move'], 'nothing happened without the yes')
  const [a] = await t.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "id" = $1`, asked.actionId)
  must(await approvals.approve('firm-a', 'asha', [{ id: asked.actionId!, hash: a!.hash }]))
  assert.equal((await gate.executeApproved('firm-a', asked.actionId!)).status, 'done')
  assert.equal(ran.length, 3)
})

test('reading can be asked about too, everywhere or in one project', { skip }, async () => {
  must(await rules.add(asha, { thing: 'mail', place: null }))
  assert.equal((await (await job())('mail.read', { id: '1' })).status, 'waiting')
  must(await rules.add(asha, { thing: 'pc-get', place: { kind: 'project', id: 'p1' } }))
  assert.equal((await (await job(asha, 'p1'))('pc.get', { path: 'C:\\a.pdf' })).status, 'waiting')
  assert.equal((await (await job(asha, null))('pc.get', { path: 'C:\\a.pdf' })).status, 'done')
})

test('a rule loosens nothing: refused stays refused, sending still needs the fingerprint, a senior still decides', { skip }, async () => {
  await t.q(`INSERT INTO "CoworkerOwnRule" ("id","organizationId","userId","thing","acts","createdAt") VALUES ('odd','firm-a','asha','mail','{mail.send,tasks.status}',now())`)
  await t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","seniorUserId","createdBy") VALUES ('s','firm-a','senior','tasks','status','boss','boss')`)
  const act = await job()
  assert.equal((await act('mail.send', { id: 'bad' })).status, 'refused')
  const sent = await act('mail.send', { id: '1' })
  const task = await act('tasks.status', { project: 'p1' })
  const rows = await t.q(`SELECT "reason","needsStepUp","seniorUserId" FROM "CoworkerAction" WHERE "id" = ANY($1::text[]) ORDER BY "createdAt"`, [sent.actionId, task.actionId])
  assert.deepEqual(rows, [{ reason: 'send', needsStepUp: true, seniorUserId: null }, { reason: 'senior', needsStepUp: true, seniorUserId: 'boss' }])
})

test('one person’s rule is nobody else’s, and ending it brings back what was before', { skip }, async () => {
  await standingYes('asha'); await standingYes('ravi')
  const { id } = must(await rules.add(asha, { thing: 'pc-move', place: null }))
  assert.equal((await (await job(ravi))('pc.move', move('X:\\a.pdf'))).status, 'done')
  must(await rules.add(asha, { thing: 'pc-get', place: null }))
  assert.equal((await (await job())('pc.get', { path: 'X:\\a.pdf' })).status, 'waiting')
  assert.equal((await (await job(P('firm-b', 'asha')))('pc.get', { path: 'X:\\a.pdf' })).status, 'done', 'the same person number in another firm is another person')
  for (const other of [ravi, boss, zoya, P('firm-b', 'asha')]) assert.deepEqual([await rules.end(other, id), (await rules.list(other)).rules], [{ ok: false, why: 'not-found' }, []])
  const act = await job()
  const key = randomUUID()
  assert.equal((await act('pc.move', move('X:\\a.pdf'), key)).status, 'waiting')
  must(await rules.end(asha, id))
  assert.deepEqual(await rules.end(asha, id), { ok: false, why: 'not-found' })
  assert.equal((await act('pc.move', move('X:\\a.pdf'), key)).status, 'waiting', 'the same step after a restart gives the same answer')
  assert.equal((await act('pc.move', move('X:\\z.pdf'))).status, 'done')
  const events = await t.q<{ event: string; actorId: string }>(`SELECT "event","actorId" FROM "CoworkerRecord" WHERE "event" LIKE 'own-rule%' ORDER BY "seq" DESC LIMIT 2`)
  assert.deepEqual(events, [{ event: 'own-rule-ended', actorId: 'asha' }, { event: 'own-rule-made', actorId: 'asha' }])
})

test('the form: only real things and places, the same rule once, also when saved twice at once', { skip }, async () => {
  for (const [ask, why] of [[{ thing: 'send everything', place: null }, 'not-found'], [{ thing: '__proto__', place: null }, 'not-found'], [{ thing: 'mail', place: { kind: 'project', id: 'p2' } }, 'bad-place'], [{ thing: 'mail', place: { kind: 'project', id: 'p9' } }, 'bad-place'],
    [{ thing: 'mail', place: { kind: 'folder', id: 'X:\\' } }, 'bad-place'], [{ thing: 'pc-move', place: { kind: 'folder', id: 'my X drive' } }, 'bad-place'], [{ thing: 'pc-move', place: { kind: 'folder', id: 'X:loose' } }, 'bad-place']] as const) {
    assert.deepEqual([await rules.add(asha, ask), await rules.try(asha, ask)], [{ ok: false, why }, { ok: false, why }], JSON.stringify(ask))
  }
  const both = await Promise.all([rules.add(asha, X), rules.add(asha, { thing: 'pc-move', place: { kind: 'folder', id: 'x:\\' } })])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
  await (await job())('pc.get', { path: 'C:\\निविदा\\क.pdf' })
  const v = await rules.list(asha)
  assert.deepEqual(v.rules.map((r) => [r.name, r.place]), [['Moving or renaming files on my PC', { kind: 'folder', name: 'x:' }]])
  assert.deepEqual(v.folders, ['C:\\निविदा'])
  await t.q(`INSERT INTO "CoworkerOwnRule" ("id","organizationId","userId","thing","acts","placeKind","place","createdAt") SELECT 'm' || n, 'firm-a', 'asha', 'mail', '{mail.read}', 'project', 'q' || n, now() FROM generate_series(1,49) n`)
  assert.deepEqual(await rules.add(asha, { thing: 'mail', place: null }), { ok: false, why: 'too-many' })
})

test('tried first: it says how often it would have asked, with examples, and changes nothing', { skip }, async () => {
  assert.match(must(await rules.try(asha, X)).tried.words, /have done nothing yet/)
  await standingYes('asha')
  const act = await job()
  for (let n = 0; n < 12; n++) await act('pc.move', move(`X:\\old ${n}.pdf`))
  await act('pc.move', move('C:\\e.pdf'))
  await act('pc.get', { path: 'X:\\f.pdf' })
  await act('pc.bin', { path: 'X:\\g.pdf' })
  await (await job(ravi))('pc.move', move('X:\\ravi.pdf'))
  const count = async () => (await t.q<{ n: number }>(`SELECT (SELECT count(*) FROM "CoworkerAction")::int + (SELECT count(*) FROM "CoworkerRecord")::int + (SELECT count(*) FROM "CoworkerOwnRule")::int AS n`))[0]!.n
  const was = await count()
  const { tried } = must(await rules.try(asha, X))
  assert.deepEqual([tried.looked, tried.more, tried.words], [15, 12, 'In your last 15 steps it would have asked you 12 times more.'])
  assert.deepEqual(tried.examples.map((e) => e.what), ['Move X:\\old 11.pdf', 'Move X:\\old 10.pdf', 'Move X:\\old 9.pdf'])
  assert.equal(must(await rules.try(asha, { thing: 'memory', place: null })).tried.words, 'In your last 15 steps it would have asked you nothing more.')
  assert.equal(await count(), was)
  // For an admin's rule: the whole firm, and only this firm.
  const firm = await t.db.tx((q) => tryOnLast(q, { orgId: 'firm-a', userId: null }, (a) => (a.tool === 'pc' ? { seniorUserId: 'boss' } : null)))
  assert.deepEqual([firm.looked, firm.more], [16, 16])
  assert.equal((await t.db.tx((q) => tryOnLast(q, { orgId: 'firm-b', userId: null }, () => ({ askFirst: true })))).looked, 0)
})

test('only the last 400 steps are looked at', { skip }, async () => {
  const act = await job()
  const { actionId } = await act('mail.read', { id: '1' })
  await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","createdAt") SELECT "id" || n, "organizationId","jobId","requestKey" || n,"tool","action","risk","args","hash","summary","status","reason","createdAt" + n * interval '1 second' FROM "CoworkerAction", generate_series(1,450) n WHERE "id" = $1`, actionId)
  assert.deepEqual([must(await rules.try(asha, { thing: 'mail', place: null })).tried].map((x) => [x.looked, x.more]), [[400, 400]])
})

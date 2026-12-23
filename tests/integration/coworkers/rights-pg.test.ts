// Rights by role, on the real engine, gate and database: the model is never shown what is closed, and asking for it anyway gets a no.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { defOf } from '../../../lib/coworkers/people'
import { closedFor, Rights, type ForWhom } from '../../../lib/coworkers/rights'
import { Runner } from '../../../lib/coworkers/runner'
import { startJob } from '../../../lib/coworkers/start'
import { asha, boss, connectWorld, must, P, ravi, toolServer, zoya, type ConnectWorld } from './connect-world'
import { keys, skip } from './harness'
import { makeWorld, type Script } from './world'

let w: ConnectWorld
let rights: Rights
let mates: Mates
before(async () => {
  if (skip) return
  w = await connectWorld()
  rights = new Rights({ db: w.db, now: w.now })
  mates = new Mates({ db: w.db, now: w.now })
  await w.q(`ALTER TABLE "User" ADD COLUMN "customRoleId" text`)
  await w.q(`CREATE TABLE "CustomRole" ("id" text PRIMARY KEY, "name" text)`)
  await w.q(`INSERT INTO "CustomRole" VALUES ('site','Site staff'), ('theirs','Role of the other firm')`)
  await w.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive","customRoleId") VALUES ('meera','firm-a','meera','EMPLOYEE',true,'site'), ('gone','firm-a','gone','EMPLOYEE',false,null), ('other','firm-b','other','EMPLOYEE',true,'theirs')`)
})
after(async () => { if (!skip) await w.close() })
beforeEach(async () => { if (!skip) { await w.clean(); await w.q(`DELETE FROM "CoworkerRight"`); await w.q(`DELETE FROM "CoworkerMate"`) } })

const meera = P('firm-a', 'meera')
const staff: ForWhom = { kind: 'role', id: 'EMPLOYEE' }
const close = async (what: string, who: ForWhom = staff, except: string[] = []): Promise<string> => must(await rights.add(boss, { for: who, what, except })).id
const closed = (who: { orgId: string; userId: string }) => w.db.tx((q) => closedFor(q, who))

/** The real runner with the real coworkers, on this world's gate and model door. */
async function world(script: Script) {
  const e = await makeWorld(w.t, script)
  await w.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ('firm-a','firm','*',1000000000) ON CONFLICT DO NOTHING`)
  const runner = new Runner({ db: w.db, gate: e.gate, door: e.door, keys, now: () => e.s.clock.ms, coworker: async (orgId, id, userId, jobId) => { const c = await mates.inJob({ orgId, userId }, id, jobId); return c && defOf(c, e.registry) } })
  const act = (j: Parameters<typeof e.s.ticket>[0], name: string, args: unknown) => { const [tool, action] = name.split('.') as [string, string]; return e.gate.request({ ticket: e.s.ticket(j), requestKey: randomUUID(), tool, action, args }) }
  return { ...e, runner, act }
}

test('closed for a role: the model is not shown the tool, and asked for anyway it is refused; an admin still has it', { skip }, async () => {
  await close('tools:mail')
  await close('tools:web')
  await close('coworker:w08')
  const e = await world(() => 'ok')
  const [mine, admins] = [await e.job('hello', { coworkerId: 'w01' }), await e.job('hello', { coworkerId: 'w01', userId: 'boss' })]
  await e.runner.runOne(); await e.runner.runOne()
  const [a, b] = [e.heard.find((h) => /w05: /.test(h.rules!) && !h.rules!.includes('w08: '))!, e.heard.find((h) => h.rules!.includes('w08: '))!]
  assert.ok(a && b, 'one of the two is not told of the email coworker')
  assert.deepEqual([a.tools!.some((t) => t.startsWith('web')), b.tools!.some((t) => t.startsWith('web'))], [false, true])
  const seen = async (id: string) => (await w.q<{ without: string[] }>(`SELECT "without" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.without
  assert.deepEqual([await seen(mine.jobId), await seen(admins.jobId)], [['coworker:w08', 'tools:mail', 'tools:web'], []])
  const j = await e.s.job({ coworkerId: 'w01' })
  const no = await e.act(j, 'mail.send', { to: 'meera@example.com', text: 'x' })
  assert.deepEqual([no.status, 'why' in no && no.why], ['refused', 'closed-for-you'])
  assert.equal((await e.act(await e.s.job({ coworkerId: 'w01', userId: 'boss' }), 'mail.read', { id: '1' })).status, 'done')
  // A job whose coworker was closed can do nothing at all.
  assert.equal((await e.act(await e.s.job({ coworkerId: 'w08' }), 'files.list', {})).status, 'refused')
  assert.deepEqual(e.s.world.effects, [])
})

test('closed after the card was shown: the yes no longer runs it', { skip }, async () => {
  const e = await world(() => 'ok')
  const j = await e.s.job({ coworkerId: 'w01' })
  const asked = await e.act(j, 'mail.send', { to: 'meera@example.com', text: 'x' })
  assert.equal(asked.status, 'waiting')
  await close('tools:mail')
  must(await e.s.yes('firm-a', 'asha', [asked.actionId!]))
  const ran = await e.gate.executeApproved('firm-a', asked.actionId!)
  assert.deepEqual([ran.status, 'why' in ran && ran.why, e.s.world.effects.length], ['refused', 'closed-for-you', 0])
})

test('closed in the middle of a job: read again from its start it is shown the same list, the gate says no, and a new job has it no more', { skip }, async () => {
  let turn = 0
  const e = await world(() => (turn++ === 0 ? [['files.move', { folder: 'F', name: 'a' }]] : 'done'))
  const j = await e.job('tidy up', { coworkerId: 'w04' })
  await e.runner.runOne()
  const first = e.heard.at(-1)!
  const id = await close('tools:files')
  const [card] = await e.waiting()
  assert.ok((await e.s.approvals.reject('firm-a', 'asha', card!.id)).ok)
  await e.runner.wakeAfterAnswer('firm-a', card!.id)
  await e.runner.runOne()
  assert.equal((await e.row(j.jobId)).status, 'done')
  assert.deepEqual([e.drifted, e.heard.at(-1)!.tools], [[], first.tools], 'nothing the model was told changed')
  assert.equal((await e.act(j, 'files.list', {})).status, 'refused')
  await e.job('again', { coworkerId: 'w04' })
  await e.runner.runOne()
  assert.ok(first.tools!.some((t) => t.startsWith('files')) && !e.heard.at(-1)!.tools!.some((t) => t.startsWith('files')))
  must(await rights.end(boss, id))
  assert.deepEqual(await closed(asha), [])
  // The coworker itself closed: the job does not go on, whatever it began with.
  assert.ok(await mates.inJob(asha, 'w04', j.jobId))
  await close('coworker:w04')
  assert.equal(await mates.inJob(asha, 'w04', j.jobId), null)
})

test('a closed coworker cannot be started or given a repeating job; one somebody made loses only the closed tools', { skip }, async () => {
  await close('coworker:w11')
  await close('tools:social')
  const start = (who: typeof asha, coworkerId: string) => w.db.tx((q) => startJob(q, who, { goal: 'x', coworkerId, modelId: 'qwen' }, new Date(w.now())))
  assert.deepEqual(await start(asha, 'w11'), { ok: false, why: 'no-such-coworker' })
  assert.ok((await start(boss, 'w11')).ok)
  const { id } = must(await mates.save(asha, { name: 'Posts', does: 'Posts', instructions: 'Post', tools: ['social', 'web'] }))
  const c = (await mates.find(asha, id))!
  assert.ok(c.tools.includes('web.*') && !c.tools.includes('social.*'))
})

test('a helper that is closed is not asked: the one who leads hears it cannot be had', { skip }, async () => {
  await close('coworker:w03')
  let turn = 0
  const e = await world(() => (turn++ === 0 ? [['team.ask', { coworker: 'w03', task: 'look up fire doors' }]] : 'done'))
  const j = await e.job('fire doors', { coworkerId: 'w01' })
  for (let i = 0; i < 4; i++) await e.runner.runOne()
  assert.equal((await e.row(j.jobId)).status, 'done')
  assert.match(e.heard.at(-1)!.all, /not available/)
  assert.ok(!e.heard.some((h) => h.goal.includes('look up fire doors')), 'its model was never asked')
})

test('for a role of the firm, for one person, for everyone, and not for the ones named; another firm is never touched', { skip }, async () => {
  await close('tools:pc', { kind: 'custom-role', id: 'site' })
  await close('tools:apps', { kind: 'person', id: 'ravi' })
  await close('tools:payments', { kind: 'everyone' }, ['meera'])
  await close('tools:drive', staff, ['asha'])
  assert.deepEqual(await Promise.all([asha, ravi, meera, boss, zoya, P('firm-b', 'other'), P('firm-b', 'asha')].map(closed)), [['tools:payments'], ['tools:apps', 'tools:drive', 'tools:payments'], ['tools:drive', 'tools:pc'], ['tools:payments'], [], [], []])
  // Someone Forge cannot find counts as having every role.
  assert.deepEqual(await closed(P('firm-a', 'nobody')), ['tools:drive', 'tools:payments', 'tools:pc'])
})

test('only an admin of the firm closes and opens; what does not exist is refused; the same twice is one', { skip }, async () => {
  const ask = { for: staff, what: 'tools:mail' }
  for (const who of [asha, P('firm-b', 'boss')]) assert.deepEqual([await rights.list(who), await rights.add(who, ask), await rights.try(who, ask)], [null, { ok: false, why: 'not-allowed' }, { ok: false, why: 'not-allowed' }])
  const id = await close('tools:mail')
  for (const who of [asha, zoya]) assert.equal((await rights.end(who, id)).ok, false)
  for (const what of ['tools:plan', 'tools:nothing', 'coworker:w01', 'coworker:w99', 'added:x', 'x', 'tools:toString']) assert.deepEqual(await rights.add(boss, { for: staff, what }), { ok: false, why: 'not-found' }, what)
  for (const who of [{ kind: 'role', id: 'KING' }, { kind: 'custom-role', id: 'theirs' }, { kind: 'person', id: 'zoya' }, { kind: 'person', id: 'gone' }] as ForWhom[]) assert.deepEqual(await rights.add(boss, { for: who, what: 'tools:web' }), { ok: false, why: 'not-found' }, JSON.stringify(who))
  assert.deepEqual(await rights.add(boss, { for: staff, what: 'tools:web', except: ['zoya'] }), { ok: false, why: 'not-found' })
  const many = await Promise.all(Array.from({ length: 6 }, () => rights.add(boss, { for: staff, what: 'tools:web' })))
  assert.equal(many.filter((r) => r.ok).length, 1)
  const v = (await rights.list(boss))!
  assert.deepEqual(v.rules.map((r) => [r.for, r.what, r.by]).sort(), [['All employees', 'Email', 'boss'], ['All employees', 'Search and read the web', 'boss']])
  assert.deepEqual(v.roles.map((r) => r.name), ['Everyone', 'All employees', 'All admins', 'All main admins', 'Site staff'])
  assert.ok(!v.people.some((p) => p.id === 'zoya' || p.id === 'gone'))
  const events = await w.q<{ event: string; actorId: string }>(`SELECT "event","actorId" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" LIKE 'right-%' ORDER BY "seq" DESC LIMIT 2`)
  assert.deepEqual(events, [{ event: 'right-closed', actorId: 'boss' }, { event: 'right-closed', actorId: 'boss' }])
})

test('tried first: how many people it is for and who of them used it lately; nothing is stored', { skip }, async () => {
  const j = await w.job(ravi, 'w03')
  await w.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt") VALUES ('u1','firm-a',$1,'k','web','search','R','{}',repeat('a', 64),'x','done',$2::timestamptz)`, j.jobId, new Date(w.now() - 86_400_000).toISOString())
  assert.deepEqual(must(await rights.try(boss, { for: staff, what: 'tools:web' })), { ok: true, people: 3, used: ['ravi'], words: 'This is for 3 people. 1 of them used it in the last 30 days.' })
  assert.deepEqual(must(await rights.try(boss, { for: { kind: 'person', id: 'ravi' }, what: 'coworker:w03' })).used, ['ravi'])
  assert.equal(must(await rights.try(boss, { for: staff, what: 'tools:web', except: ['ravi'] })).words, 'This is for 2 people. None of them used it in the last 30 days.')
  assert.deepEqual(await closed(ravi), [])
})

test('one connected tool can be closed too: it is not found, and its number does not help', { skip }, async () => {
  const { reply, server } = toolServer()
  w.out.hosts.set('tools.example', reply)
  const { id } = await w.accepted()
  await close(`added:${id}`, staff, ['ravi'])
  const [a, r] = [await w.job(asha), await w.job(ravi)]
  const find = async (j: typeof a) => JSON.stringify(await j.act('added', 'find', { words: 'price of a material' }))
  assert.ok(!(await find(a)).includes('get_rate') && (await find(r)).includes('get_rate'))
  const use = { tool: { id, name: 'Materials' }, action: 'get_rate', details: { item: 'cement' } }
  assert.equal((await a.act('added', 'read', use)).status, 'failed')
  assert.equal(server.ran.length, 0)
  assert.equal((await r.act('added', 'read', use)).status, 'done')

})

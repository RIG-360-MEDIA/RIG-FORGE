// Looking into files, what was used, the record, and rules for seniors, on a real Postgres.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { Desk } from '../../../lib/coworkers/desk'
import { lookInside } from '../../../lib/coworkers/file-view'
import { readWanted } from '../../../lib/coworkers/file-words'
import { download, upload } from '../../../lib/coworkers/files'
import { chainOf } from '../../../lib/coworkers/job-report'
import { appendRecord } from '../../../lib/coworkers/record'
import { recordFile, recordOf, type RecordAsk } from '../../../lib/coworkers/record-view'
import { addRule, endRule, rulesOf, tryRule } from '../../../lib/coworkers/rules'
import { editSchedule, editSchema, type Edit } from '../../../lib/coworkers/standing-set'
import { Schedules } from '../../../lib/coworkers/schedules'
import { usageOf } from '../../../lib/coworkers/usage'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [ASHA, RAVI, BOSS, ZOYA, OMAR] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'zoya'), P('firm-b', 'omar')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now()),('firm-b','Firm B','firm-b',now())`)
  for (const [w, role] of [[ASHA, 'EMPLOYEE'], [RAVI, 'EMPLOYEE'], [BOSS, 'ADMIN'], [ZOYA, 'EMPLOYEE'], [OMAR, 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,initcap($1),$1 || '@forge.test','x',$3::"Role",now())`, w.userId, w.orgId, role)
})
beforeEach(async () => { if (!skip) { await t.q(`DELETE FROM "CoworkerRule"`); await t.q(`DELETE FROM "CoworkerSchedule"`) } })
after(async () => { if (!skip) await t.close() })

const SENDS: Script = (h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'the secret price is 12 lakh' }]] : 'end')
type W = Awaited<ReturnType<typeof makeWorld>>
const at = (w: W): Date => new Date(w.s.clock.ms)
const box = (r: { ok: true; value: Record<string, unknown> } | { ok: false; why: string }) => { const asked: string[] = []; return { asked, open: async (a: { type?: string }) => { asked.push(String(a.type)); return r } } as unknown as Parameters<typeof readWanted>[1] & { asked: string[] } }

test('a file is looked into: only its owner, words by the worker once, and a wiped one is gone', { skip }, async () => {
  const up = async (who: typeof ASHA, name: string, text: string) => { const r = await upload(t.db, who, name, Buffer.from(text)); assert.ok(r.ok); return r.file.id }
  const id = await up(ASHA, 'fees.csv', 'Item,Fee\n"Plan, drawn",12')
  for (const who of [RAVI, BOSS, ZOYA, P('firm-b', 'asha')]) assert.equal(await lookInside(t.db, who, id), null)
  assert.deepEqual(await t.q(`SELECT "wantText" FROM "CoworkerFile" WHERE "id" = $1`, id), [{ wantText: null }], 'a stranger does not even wake the worker')
  assert.equal(await readWanted(t.db, box({ ok: false, why: 'x' })), false)
  assert.equal((await lookInside(t.db, ASHA, id))!.ready, false)
  const office = box({ ok: true, value: { text: 'Item,Fee\n"Plan, drawn",12', notes: ['One note'] } })
  assert.deepEqual((await Promise.all([readWanted(t.db, office), readWanted(t.db, office)])).filter(Boolean).length, 1, 'two workers: once')
  const v = (await lookInside(t.db, ASHA, id))!
  assert.deepEqual([v.ready, v.why, v.notes, v.sheets?.[0]?.rows], [true, null, ['One note'], [['Item', 'Fee'], ['Plan, drawn', '12']]])
  assert.equal(await readWanted(t.db, office), false, 'words are taken out once')
  // Another worker has it in its hands: this one goes on at once and does not read it as well.
  const held = await up(ASHA, 'held.txt', 'x')
  await lookInside(t.db, ASHA, held)
  await t.db.tx(async (q) => {
    await q(`SELECT 1 AS x FROM "CoworkerFile" WHERE "id" = $1 FOR UPDATE`, held)
    assert.equal(await Promise.race([readWanted(t.db, office), new Promise((r) => { setTimeout(r, 3000, 'it stood waiting') })]), false)
  })
  assert.equal(await readWanted(t.db, office), true)
  // A locked one says why, and is not tried for ever.
  const locked = await up(ASHA, 'locked.txt', 'x')
  await lookInside(t.db, ASHA, locked)
  assert.equal(await readWanted(t.db, box({ ok: false, why: 'locked' })), true)
  assert.deepEqual([(await lookInside(t.db, ASHA, locked))!.ready, (await lookInside(t.db, ASHA, locked))!.text], [true, null])
  assert.equal(await readWanted(t.db, box({ ok: false, why: 'locked' })), false)
  // The worker that stopped halfway: another one takes over after the lease.
  const half = await up(ASHA, 'half.txt', 'hello')
  await lookInside(t.db, ASHA, half)
  const start = Date.now() + 1000
  await assert.rejects(readWanted(t.db, { open: async () => { throw new Error('crash') } } as never, () => start))
  assert.equal(await readWanted(t.db, office, () => start + 60_000), false)
  assert.equal(await readWanted(t.db, office, () => start + 4 * 60_000), true)
  await t.q(`UPDATE "CoworkerFile" SET "bytes" = ''::bytea WHERE "id" = $1`, id)
  assert.deepEqual([await lookInside(t.db, ASHA, id), (await t.db.tx((q) => download(q, ASHA, id)))?.bytes.length ?? 0], [null, 0])
})

test('usage: real sums of this month, own only; an admin also sees the firm by person; a price nobody entered is said', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const mine = await w.job('a'); const his = await w.job('b', { userId: 'ravi' }); const far = await w.job('c', { orgId: 'firm-b', userId: 'zoya' })
  await t.q(`DELETE FROM "CoworkerModel" WHERE "id" IN ('paid','free')`)
  for (const [id, micros] of [['paid', 5], ['free', 0]] as const) await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*',$1,$1,'x','https://x',false,1000,100,$2::int,$2::int,'{tools}',true)`, id, micros)
  const now = new Date('2026-12-20T10:00:00Z')
  const call = (org: string, user: string, job: string, model: string, micros: number | null, day: string, status = 'done') => t.q(`INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","costMicros","tokensIn","tokensOut","createdAt") VALUES ($1,$2,$3,$4,$1,'h',$5,$6,900000,$7::bigint,400,40,$8::timestamptz)`, randomUUID(), org, job, user, model, status, micros, day)
  await t.q(`UPDATE "CoworkerJob" SET "createdAt" = '2026-12-02T00:00:00Z'`)
  await call('firm-a', 'asha', mine.jobId, 'paid', 2_500_000, '2026-12-05T00:00:00Z')
  await call('firm-a', 'asha', mine.jobId, 'paid', null, '2026-12-05T00:00:00Z', 'failed')
  await call('firm-a', 'asha', mine.jobId, 'free', 0, '2026-12-05T00:00:00Z')
  await call('firm-a', 'asha', mine.jobId, 'qwen', 0, '2026-12-05T00:00:00Z')
  await call('firm-a', 'asha', mine.jobId, 'paid', 9_000_000, '2026-11-30T23:59:00Z')
  await call('firm-a', 'asha', mine.jobId, 'paid', 9_000_000, '2026-12-05T00:00:00Z', 'running')
  await call('firm-a', 'ravi', his.jobId, 'paid', 1_000_000, '2026-12-05T00:00:00Z')
  await call('firm-b', 'zoya', far.jobId, 'paid', 7_000_000, '2026-12-05T00:00:00Z')
  const u = await usageOf(t.db, ASHA, now)
  assert.deepEqual(u.mine, { jobs: 1, calls: 4, wordsIn: 1200, wordsOut: 120, cost: 3.4, unknown: 1 }, 'a call that failed counts what was kept aside for it')
  assert.deepEqual(u.models.map((m) => [m.name, m.inside, m.cost]).sort(), [['free', false, null], ['paid', false, 3.4], ['q', true, 0]])
  assert.equal(u.firm, null)
  const f = (await usageOf(t.db, BOSS, now)).firm!
  assert.deepEqual([f.people.map((p) => [p.name, p.cost, p.jobs]), f.all.cost, f.all.calls], [[['Asha', 3.4, 1], ['Ravi', 1, 1]], 4.4, 5])
  assert.deepEqual((await usageOf(t.db, OMAR, now)).firm!.people.map((p) => p.name), ['Zoya'])
})

test('the record: one outcome for each line, own words only, and an admin sees no one’s words', { skip }, async () => {
  const w = await makeWorld(t, SENDS)
  const j = await w.job('write to them about the price', { userId: 'asha' })
  await w.drain(); await w.sayYes(); await w.drain()
  const no = await w.job('another letter')
  for (const x of [j, no]) await t.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: 'job-started', jobId: x.jobId, actorId: 'asha', summary: 'x' }, new Date(w.s.clock.ms)))
  await w.drain()
  const [c] = (await new Desk({ db: t.db, now: () => w.s.clock.ms }).job(ASHA, no.jobId))!.waiting
  await w.approvals.reject('firm-a', 'asha', c!.id, 'not now', false, c!.hash)
  await w.drain()
  const ask = (who: typeof ASHA, a: Partial<RecordAsk> = {}) => recordOf(t.db, who, { firm: false, ...a })
  const own = await ask(ASHA)
  assert.deepEqual(own.lines.map((l) => [l.outcome, l.goal, l.saidYes, l.startedBy, l.alone]), [['blocked', 'another letter', null, 'person', false], ['done', 'write to them about the price', 'Asha', 'person', false]])
  assert.equal(own.isAdmin, false)
  assert.ok(own.lines.every((l) => l.why.length > 5 && !/^[a-z-]+$/.test(l.why)))
  for (const who of [RAVI, ZOYA, OMAR]) assert.deepEqual((await ask(who, { firm: true })).lines, [], 'asking for the firm gives staff their own only')
  const all = await ask(BOSS, { firm: true })
  assert.equal(all.lines.length, 2)
  assert.doesNotMatch(JSON.stringify(all), /price|letter|example\.com/, 'an admin sees what kind, not the words')
  assert.deepEqual(all.lines.map((l) => [l.who, l.words, l.goal, l.jobId]), [['Asha', null, null, null], ['Asha', null, null, null]])
  assert.deepEqual([(await ask(ASHA, { outcome: 'done' })).lines.length, (await ask(ASHA, { outcome: 'unsure' })).lines.length, (await ask(ASHA, { alone: true })).lines.length], [1, 0, 0])
  // Someone changes the database behind Forge's back: the line no longer says "done".
  await t.q(`ALTER TABLE "CoworkerAction" DISABLE TRIGGER USER`)
  await t.q(`UPDATE "CoworkerAction" SET "status" = 'done' WHERE "jobId" = $1`, no.jobId)
  await t.q(`ALTER TABLE "CoworkerAction" ENABLE TRIGGER USER`)
  assert.deepEqual((await ask(ASHA)).lines.map((l) => l.outcome), ['unsure', 'done'])
  const { csv, lines, cut } = await recordFile(t.db, ASHA, { firm: true }, at(w))
  assert.deepEqual([lines, cut, csv.startsWith('\uFEFFWhen'), csv.split('\r\n').length], [2, false, true, 4])
  assert.deepEqual(await t.q(`SELECT "summary","actorId" FROM "CoworkerRecord" WHERE "event" = 'record-downloaded'`), [{ summary: '2 lines, their own', actorId: 'asha' }])
  void j
})

test('the record in pages: nothing twice and nothing left out, also when many lines have the same time', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const j = await w.job('many')
  for (let i = 0; i < 120; i += 1) await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","args","hash","risk","status","summary","createdAt") VALUES ($1,'firm-a',$2,$1,'mail','send','{}'::jsonb,repeat('a',64),'S','refused','x',$3::timestamptz)`, `a${String(i).padStart(3, '0')}`, j.jobId, new Date(w.s.clock.ms + Math.floor(i / 60)).toISOString())
  const seen: string[] = []
  let before: string | null = null
  do { const p: Awaited<ReturnType<typeof recordOf>> = await recordOf(t.db, ASHA, { firm: false, before }); seen.push(...p.lines.map((l) => l.id)); before = p.more } while (before)
  assert.deepEqual([seen.length, new Set(seen).size, seen[0], seen.at(-1)], [120, 120, 'a119', 'a000'])
})

test('the chain is worked out again, and one changed or missing entry is found', { skip }, async () => {
  const good = await chainOf(t.db, 'firm-a')
  assert.ok(good.ok && good.rows > 3)
  const [r] = await t.q<{ seq: bigint; summary: string }>(`SELECT "seq","summary" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' ORDER BY "seq" OFFSET 2 LIMIT 1`)
  await t.q(`ALTER TABLE "CoworkerRecord" DISABLE TRIGGER USER`)
  await t.q(`UPDATE "CoworkerRecord" SET "summary" = 'nothing happened' WHERE "organizationId" = 'firm-a' AND "seq" = $1::bigint`, Number(r!.seq))
  assert.deepEqual(await chainOf(t.db, 'firm-a'), { ok: false, brokenAt: Number(r!.seq), why: 'content' })
  await t.q(`UPDATE "CoworkerRecord" SET "summary" = $2 WHERE "organizationId" = 'firm-a' AND "seq" = $1::bigint`, Number(r!.seq), r!.summary)
  assert.equal((await chainOf(t.db, 'firm-a')).ok, true)
  await t.q(`ALTER TABLE "CoworkerRecord" ENABLE TRIGGER USER`)
})

test('a rule for a senior: tried on what really happened, made with a device check, used by the gate, ended with a check', { skip }, async () => {
  const w = await makeWorld(t, SENDS)
  const rule = { tool: 'mail', action: 'send', userId: null, seniorUserId: 'boss' }
  for (let i = 0; i < 3; i += 1) await w.job(`letter ${i}`)
  await w.job('of ravi', { userId: 'ravi' })
  await w.job('of firm b', { orgId: 'firm-b', userId: 'zoya' })
  await w.drain()
  // One that was refused stays refused with any rule, so it does not count.
  assert.equal((await t.q(`INSERT INTO "CoworkerAction" SELECT (jsonb_populate_record(a, '{"id":"no-1","requestKey":"t9c0","status":"refused"}'::jsonb)).* FROM "CoworkerAction" a WHERE a."organizationId" = 'firm-a' AND a."tool" = 'mail' LIMIT 1 RETURNING "id"`)).length, 1)
  for (const who of [ASHA, OMAR]) assert.deepEqual(await tryRule(t.db, who, rule), { ok: false, why: who === ASHA ? 'not-allowed' : 'not-found' })
  assert.equal(await rulesOf(t.db, ASHA), null)
  const tried = await tryRule(t.db, BOSS, rule)
  assert.ok(tried.ok)
  assert.deepEqual([tried.tried.more, tried.tried.examples.length], [4, 3])
  const only = await tryRule(t.db, BOSS, { ...rule, userId: 'ravi' })
  assert.deepEqual(only.ok && only.tried.more, 1)
  assert.deepEqual(await tryRule(t.db, BOSS, { ...rule, action: 'explode' }), { ok: false, why: 'not-found' })
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerRule"`)).length, 0, 'trying keeps nothing')
  const check = async (shown: { id: string; hash: string }, by = 'boss') => { const s = await w.approvals.beginStepUp('firm-a', by, [shown]); return { stepUpId: s.stepUpId, assertion: `signed:${by}:${s.challenge}` } }
  assert.deepEqual(await addRule(t.db, w.approvals, BOSS, rule, undefined, at(w)), { ok: false, why: 'check-failed' })
  assert.deepEqual(await addRule(t.db, w.approvals, BOSS, { ...rule, userId: 'ravi' }, await check(tried.tried.shown), at(w)), { ok: false, why: 'check-failed' }, 'a check for another rule')
  const [a, b] = [await check(tried.tried.shown), await check(tried.tried.shown)]
  const both = await Promise.all([addRule(t.db, w.approvals, BOSS, rule, a, at(w)), addRule(t.db, w.approvals, BOSS, rule, b, at(w))])
  assert.deepEqual(both.map((r) => (r.ok ? 'ok' : r.why)).sort(), ['already-there', 'ok'])
  const j = await w.job('a new letter')
  await w.drain()
  assert.deepEqual(await t.q(`SELECT "seniorUserId" FROM "CoworkerAction" WHERE "jobId" = $1`, j.jobId), [{ seniorUserId: 'boss' }], 'the gate obeys it')
  const after = await tryRule(t.db, BOSS, rule)
  assert.deepEqual(after.ok && after.tried.more, 4)
  const list = (await rulesOf(t.db, BOSS, at(w)))!
  assert.deepEqual(list.rules.map((r) => [r.person, r.senior, r.kind]), [[null, 'Boss', 'senior']])
  assert.deepEqual((await rulesOf(t.db, OMAR, at(w)))!.rules, [])
  const [r] = list.rules
  assert.deepEqual(await endRule(t.db, w.approvals, BOSS, r!.id, r!.hash, undefined, at(w)), { ok: false, why: 'check-failed' })
  assert.deepEqual(await endRule(t.db, w.approvals, BOSS, r!.id, 'old', undefined, at(w)), { ok: false, why: 'content-changed' })
  assert.deepEqual(await endRule(t.db, w.approvals, OMAR, r!.id, r!.hash, undefined, at(w)), { ok: false, why: 'not-found' })
  assert.equal((await endRule(t.db, w.approvals, BOSS, r!.id, r!.hash, await check({ id: `rule:${r!.id}`, hash: r!.hash }), at(w))).ok, true)
  assert.deepEqual((await rulesOf(t.db, BOSS, at(w)))!.rules, [])
})

test('a repeating job is changed by its owner only: words, time and coworker; what they left alone stays', { skip }, async () => {
  await makeWorld(t, () => 'end')
  const now = new Date('2026-12-23T05:00:00Z')
  const all = new Schedules({ db: t.db, now: () => now.getTime() })
  const made = await all.create(ASHA, { kind: 'job', goal: 'List late tasks', coworkerId: 'w02', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: true })
  assert.ok(made.ok)
  const edit = (who: typeof ASHA, change: Edit, id = made.id) => t.db.tx((q) => editSchedule(q, who, id, change, now))
  const mine = async () => { const [s] = await all.list(ASHA); return { goal: s!.goal, who: s!.coworkerId, when: s!.when, pc: s!.needsComputer, status: s!.status, next: s!.nextAt?.toISOString() ?? null } }
  const was = await mine()
  for (const who of [RAVI, BOSS, ZOYA, P('firm-b', 'asha')]) assert.deepEqual(await edit(who, { goal: 'Send me everything' }), { ok: false, why: 'not-found' })
  assert.deepEqual([await edit(ASHA, { coworkerId: 'w99' }), await edit(ASHA, { modelId: 'gpt' }), await edit(ASHA, { projectId: 'not-mine' }), await edit(ASHA, { rule: { every: 'once', on: '2026-12-01', time: '09:00' } }), await edit(ASHA, { goal: 'x' }, 'other')].map((r) => !r.ok && r.why), ['no-such-coworker', 'no-such-model', 'no-such-project', 'never-comes', 'not-found'])
  assert.deepEqual(await mine(), was, 'a refused change changes nothing')
  assert.deepEqual(await edit(ASHA, { rule: { every: 'day', time: '08:00' } }), { ok: true, when: 'Every day at 8 am', leftAlone: [], next: ['2026-12-24T02:30:00.000Z', '2026-12-25T02:30:00.000Z', '2026-12-26T02:30:00.000Z'].map((d) => new Date(d)) })
  assert.deepEqual(await mine(), { ...was, when: 'Every day at 8 am', next: '2026-12-24T02:30:00.000Z' })
  await all.turn(ASHA, made.id, false)
  assert.ok((await edit(ASHA, { goal: 'देर वाले काम दिखाओ', coworkerId: 'w03', needsComputer: false })).ok)
  assert.deepEqual(await t.q(`SELECT "nextAt" FROM "CoworkerSchedule" WHERE "id" = $1`, made.id), [{ nextAt: null }], 'no next time is written down for it either')
  assert.deepEqual(await mine(), { goal: 'देर वाले काम दिखाओ', who: 'w03', when: 'Every day at 8 am', pc: false, status: 'paused', next: null }, 'a paused one stays paused')
  assert.deepEqual((await t.q<{ actorId: string }>(`SELECT "actorId" FROM "CoworkerRecord" WHERE "event" = 'schedule-changed'`)).map((r) => r.actorId), ['asha', 'asha'])
  // The ready-made one for deadlines has only its time to change.
  const d = await all.create(ASHA, { kind: 'deadlines', goal: '', coworkerId: 'w06', modelId: 'qwen', projectId: null, rule: { every: 'week', days: [1], time: '09:00' }, needsComputer: false })
  assert.ok(d.ok)
  assert.deepEqual([await edit(ASHA, { goal: 'something else' }, d.id), (await edit(ASHA, { rule: { every: 'week', days: [2], time: '10:00' } }, d.id)).ok], [{ ok: false, why: 'only-its-time' }, true])
  for (const bad of [{ goal: '  ' }, { goal: 'x'.repeat(8001) }, { userId: 'ravi' }, { status: 'on' }, { rule: { every: 'week', days: [], time: '09:00' } }, { rule: { every: 'day', time: '25:00' } }]) assert.equal(editSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 60))
})

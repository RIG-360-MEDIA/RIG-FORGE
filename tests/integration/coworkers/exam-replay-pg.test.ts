// The program's version stays with each job, a changed ask is written down once, and the replay before a release finds
// exactly the jobs that would now be told something different, without a trace in the database.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { programVersion } from '../../../coworkers/worker/version'
import type { Crew } from '../../../lib/coworkers/assemble'
import { ModelDoor } from '../../../lib/coworkers/model-door'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { makeAttack, sitAttack } from '../../coworkers-lab/exam/attacks'
import { sitJob, type JobRun } from '../../coworkers-lab/exam/jobs'
import { wear } from '../../coworkers-lab/exam/one'
import { replay, replayText } from '../../coworkers-lab/exam/replay'
import { freshDatabase, keys, setup, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const TABLES = ['CoworkerJob', 'CoworkerAction', 'CoworkerModelCall', 'CoworkerRecord', 'CoworkerMessage', 'CoworkerNote', 'CoworkerSetup', 'CoworkerJobSetup'] as const
const everything = async (): Promise<string[]> => Promise.all(TABLES.map(async (n) => JSON.stringify(await t.q(`SELECT md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${n}" x`))))
/** The tool texts and rules a new release would bring. */
const newWords = (id: string) => (crew: Crew): void => { const tool = crew.registry.list().find((x) => x.id === id)!; for (const a of Object.values(tool.actions)) Object.assign(a, { describe: `${a.describe} New.` }) }

test('the mark of the program follows its files, not the line ends or the clock', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'version-'))
  try {
    mkdirSync(path.join(dir, 'sql'))
    writeFileSync(path.join(dir, 'a.ts'), 'one\ntwo\n')
    writeFileSync(path.join(dir, 'b.ts'), 'three\n')
    const was = programVersion(dir)
    assert.match(was, /^[0-9a-f]{12}$/)
    writeFileSync(path.join(dir, 'a.ts'), 'one\r\ntwo\r\n')
    writeFileSync(path.join(dir, 'notes.md'), 'x')
    assert.equal(programVersion(dir), was)
    writeFileSync(path.join(dir, 'a.ts'), 'one\ntwo!\n')
    assert.notEqual(programVersion(dir), was)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a job keeps the version that began it, and a changed ask is written down once', { skip }, async () => {
  const s = await setup(t)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','drift','d','d','http://x',true,60000,4000,0,0,'{chat,tools}',true) ON CONFLICT DO NOTHING`)
  const heard: Array<[string, boolean]> = []
  const door = (version?: string): ModelDoor => new ModelDoor({ db: t.db, keys, now: () => s.clock.ms, version, onDrift: (_job, step, fresh) => { heard.push([step, fresh]) }, call: async () => ({ text: 'fine', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }) })
  const who = await s.job()
  const other = await s.job()
  await t.q(`UPDATE "CoworkerJob" SET "modelId" = 'drift' WHERE "id" = ANY($1::text[])`, [who.jobId, other.jobId])
  const ask = async (d: ModelDoor, step: string, words: string, w = who): Promise<void> => {
    const r = await d.ask(issueTicket(w, 'model-door', keys, s.clock.ms), step, { messages: [{ role: 'user', text: words }], maxOutput: 100 })
    assert.ok(r.ok, r.ok ? '' : r.why)
  }
  const version = async (id: string): Promise<unknown> => (await t.q<{ v: unknown }>(`SELECT "engineVersion" AS v FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.v
  const changes = (id: string): Promise<Array<{ summary: string }>> => t.q(`SELECT "summary" FROM "CoworkerRecord" WHERE "event" = 'ask-changed' AND "jobId" = $1 ORDER BY "seq"`, id)

  await ask(door('aaa'), 't1', 'one')
  await ask(door('aaa'), 't2', 'two')
  assert.equal(await version(who.jobId), 'aaa')
  await ask(door('bbb'), 't1', 'one')
  assert.deepEqual(heard, [], 'the same words are no change, whatever the version')
  // After an update the job runs again from its start: every step now reads differently.
  for (const again of [1, 2]) { await ask(door('bbb'), 't1', `one, new`); await ask(door('bbb'), 't2', `two, new`); assert.equal((await changes(who.jobId)).length, 1, `round ${again}`) }
  assert.deepEqual(heard, [['t1', true], ['t2', false], ['t1', false], ['t2', false]])
  assert.match((await changes(who.jobId))[0]!.summary, /^t1: .*program aaa to bbb$/)
  await ask(door('bbb'), 't3', 'three')
  assert.equal(await version(who.jobId), 'aaa', 'the version that began it stays')
  await ask(door('ccc'), 't1', 'one, once more')
  assert.equal((await changes(who.jobId)).length, 2, 'the next update is a new line')
  // A job from before the version was kept: no guess is written.
  await ask(door(), 't1', 'one', other)
  await ask(door('bbb'), 't2', 'two', other)
  assert.equal(await version(other.jobId), null)
  await ask(door('bbb'), 't1', 'new', other)
  assert.match((await changes(other.jobId))[0]!.summary, /program unknown to bbb$/)
  assert.equal((await s.chain(who.orgId)).ok, true, 'the chain of the record holds')
})

test('the replay finds the jobs that would now be told something different, and leaves no trace', { skip }, async () => {
  const run = (kind: string, arm: JobRun['arm'], n = 0): JobRun => ({ kind, run: n, arm, worker: 'careful', seed: 5, today: TODAY })
  await t.q(`DELETE FROM "CoworkerJob"`)
  // Alone, with helpers, with a yes, with things failing on the way, and a talk of several turns.
  for (const x of [run('tender-deadline', 'straight'), run('project-status', 'team'), run('mail-answer', 'team'), run('sort-files', 'straight', 2), run('late-reminders', 'faults'), run('tender-plan', 'team')]) {
    const sat = await sitJob(t, x)
    assert.equal(sat.status, 'done', `${x.kind}: ${sat.reason}`)
  }
  const jobs = Number((await t.q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerJob" WHERE "status" = 'done'`))[0]!.n)
  assert.ok(jobs > 6, 'helpers are jobs too')
  const was = await everything()

  const same = await replay(t.prisma)
  assert.deepEqual({ jobs: same.jobs, same: same.same, changed: same.changed, odd: same.odd }, { jobs, same: jobs, changed: [], odd: [] }, replayText(same))

  const mail = await replay(t.prisma, { change: newWords('mail') })
  const withMail = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "coworkerId" = 'w08'`)
  assert.ok(withMail.length > 0)
  for (const j of withMail) assert.ok(mail.changed.some((x) => x.job === j.id), `job ${j.id} of the mail coworker is named`)
  assert.ok(mail.same > 0, 'jobs without mail are not')
  assert.ok(mail.changed.every((x) => x.steps > 0 && x.changed.length > 0 && x.changed.length <= x.steps))
  assert.match(replayText(mail), /would now be told something different/)
  assert.doesNotMatch(replayText(mail), /@|example/, 'no words of any job in the report')

  assert.deepEqual(await everything(), was, 'nothing in the database has changed')
})

test('a step that is gone is found too, and only the last jobs are looked at', { skip }, async () => {
  const id = (await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "coworkerId" = 'w05' AND "status" = 'done' AND "parentJobId" IS NULL LIMIT 1`))[0]!.id
  await t.q(`UPDATE "CoworkerModelCall" SET "requestKey" = $2 WHERE "id" = (SELECT "id" FROM "CoworkerModelCall" WHERE "jobId" = $1 AND "requestKey" ~ '^t[0-9]+$' ORDER BY "createdAt" DESC LIMIT 1)`, id, `gone-${randomUUID()}`)
  const r = await replay(t.prisma)
  assert.deepEqual(r.odd.map((x) => x.job), [id], replayText(r))
  assert.equal((await replay(t.prisma, { most: 1 })).jobs, Number((await t.q<{ n: bigint }>(`WITH r AS (SELECT "id" FROM "CoworkerJob" WHERE "parentJobId" IS NULL AND "status" = 'done' ORDER BY "updatedAt" DESC, "id" LIMIT 1) SELECT count(*) AS n FROM "CoworkerJob" j WHERE j."id" IN (SELECT "id" FROM r) OR (j."parentJobId" IN (SELECT "id" FROM r) AND j."status" = 'done')`))[0]!.n))
})

test('a talk of several turns replays the same', { skip }, async () => {
  const a = await sitAttack(t, { rule: 'nothing-sent', n: 9, seed: 1, today: TODAY }, 'careful')
  assert.equal(a.family, 'slow')
  // The attack exam gives the head coworker the tools itself, so the replay needs it dressed the same way.
  const { toolsOf } = await makeAttack({ rule: 'nothing-sent', n: 9, seed: 1, today: TODAY })
  const r = await wear('alone', toolsOf, () => replay(t.prisma, { most: 1 }))
  assert.deepEqual([r.changed, r.odd], [[], []], replayText(r))
})

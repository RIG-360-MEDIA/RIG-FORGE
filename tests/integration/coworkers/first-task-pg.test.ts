// Several coworkers made from one talk: they come together, each needs its own yes, and a first task is only kept ready.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { startJob } from '../../../lib/coworkers/start'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const one = (name: string, firstTask?: string) => ['coworkers.create', { name, does: `Looks after ${name}`, instructions: 'Check twice.', tools: ['web'], ...(firstTask ? { firstTask } : {}) }] as [string, unknown]
const jobs = async (): Promise<number> => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerJob"`))[0]!.n

test('three asked for in one step, two yes, one no: only what was agreed is made, and no first task is started', { skip }, async () => {
  const mates = new Mates({ db: t.db })
  let turn = 0
  const e = await makeWorld(t, () => (turn++ === 0 ? [one('Tenders', 'Look for sewer tenders of this week.'), one('Rates', 'Compare the two rate lists.'), one('Letters', 'Draft the reminder letter.')] : 'done'), { more: () => ownTools({ db: t.db, mates, notes: null as never, schedules: null as never, skills: null as never }).filter((d) => d.id === 'coworkers') })
  const j = await e.job('make me two coworkers')
  await e.drain()
  assert.equal((await e.waiting()).length, 3, 'all three wait together, so the person sees one card')
  let made = 0
  for (let i = 0; i < 3 && (await e.waiting()).length > 0; i++) {
    for (const a of await e.waiting()) {
      const [card] = await t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerAction" WHERE "id" = $1`, a.id)
      assert.match(card!.summary, /First task, not started yet: /)
      if (card!.summary.includes('Rates')) assert.ok((await e.approvals.reject('firm-a', 'asha', a.id)).ok)
      else { assert.ok((await e.s.yes('firm-a', 'asha', [a.id])).ok); await e.gate.executeApproved('firm-a', a.id); made++ }
      await e.main.wakeAfterAnswer('firm-a', a.id)
    }
    await e.drain()
  }
  assert.equal((await e.row(j.jobId)).status, 'done')
  assert.equal(made, 2)
  assert.deepEqual((await mates.list(asha)).map((m) => [m.name, m.firstTask]).sort(), [['Letters', 'Draft the reminder letter.'], ['Tenders', 'Look for sewer tenders of this week.']])
  assert.equal(await jobs(), 1, 'only the job that made them')
})

test('the first task is offered until that coworker had a job, only to its maker, and holds no password', { skip }, async () => {
  const mates = new Mates({ db: t.db })
  const input = { name: 'Notes', does: 'Keeps notes', instructions: 'Short.', tools: ['web'] }
  assert.deepEqual(await mates.save(asha, { ...input, firstTask: 'Sign in with password: Hunter2-secret' }), { ok: false, why: 'holds-a-secret' })
  const r = await mates.save(asha, { ...input, firstTask: '  Read the notes.\u202e ' })
  assert.ok(r.ok)
  const seen = async (who = asha) => (await mates.list(who)).find((m) => m.id === r.id)?.firstTask
  assert.deepEqual([await seen(), await seen({ orgId: 'firm-a', userId: 'ravi' }), await seen({ orgId: 'firm-b', userId: 'asha' })], ['Read the notes.', undefined, undefined])
  assert.ok((await mates.save(asha, { ...input, does: 'Keeps all notes' }, r.id)).ok)
  assert.equal(await seen(), 'Read the notes.', 'a change of the form keeps it')
  assert.ok((await t.db.tx((q) => startJob(q, asha, { goal: 'Read the notes.', coworkerId: r.id, modelId: 'qwen' }, new Date()))).ok)
  assert.equal(await seen(), null)
})

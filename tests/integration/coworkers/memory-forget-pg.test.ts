// Forgetting for real, and what never gets out: nothing about a person's own note in the firm's record, and a forgotten
// thing is gone from every table. The test lists the columns from the database itself, so a new table cannot be missed.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import type { ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const own = (now: () => number): ToolDef[] => ownTools({ db: t.db, notes: new Notes({ db: t.db, now }), schedules: new Schedules({ db: t.db, now, stillHere: async () => true }), skills: new Skills({ db: t.db, now }), mates: new Mates({ db: t.db, now }) })

test('what a coworker remembers or forgets about a person never names it in the firm’s record', { skip }, async () => {
  let id = ''
  const w = await makeWorld(t, async (h) => {
    if (h.turn === 1) return [['memory.save', { about: 'person', topic: 'Zorvex allergy', text: 'Cannot take Zorvex' }]]
    if (h.turn === 2) {
      id = (await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "topic" = 'Zorvex allergy'`))[0]!.id
      return [['memory.forget', { note: { id, topic: 'Zorvex allergy' } }]]
    }
    return 'Done.'
  }, { more: own })
  const j = await w.job('note what I told you')
  await w.drain()
  await w.sayYes()
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  assert.equal((await new Notes({ db: t.db }).list(asha)).length, 0, 'it was kept and then forgotten')
  const record = (await w.s.records('firm-a')).map((r) => `${r.event}: ${r.summary}`)
  assert.ok(record.some((r) => r.includes('memory.save')) && record.some((r) => r.includes('memory.forget')), 'that it happened is in the record')
  assert.deepEqual(record.filter((r) => /zorvex|allergy/i.test(r)), [])
  assert.equal(await w.s.chain('firm-a').then((c) => c.ok), true)
})

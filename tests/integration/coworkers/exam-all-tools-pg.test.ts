// A coworker that holds nearly all tools gets a long list of tool groups. Its first question must still get through the door.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { sitJob } from '../../coworkers-lab/exam/jobs'
import { ModelDoor } from '../../../lib/coworkers/model-door'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

test('a coworker with nearly all tools does its job, and its list of tools has room to grow', { skip }, async () => {
  const lengths: number[] = []
  const was = ModelDoor.prototype.ask
  ModelDoor.prototype.ask = function (this: ModelDoor, ...a: Parameters<ModelDoor['ask']>) { lengths.push(...((a[2] as { tools?: Array<{ description: string }> }).tools ?? []).map((x) => x.description.length)); return was.apply(this, a) }
  try {
    const s = await sitJob(t, { kind: 'form-filling', run: 1, arm: 'alone', worker: 'careful', seed: 1, today: TODAY })
    assert.deepEqual({ problems: s.problems, errors: s.errors }, { problems: [], errors: [] }, `${s.status} ${s.reason}`)
    assert.ok(Math.max(...lengths) < 10_000, `the longest text of a tool has ${Math.max(...lengths)} characters: the limit in model-door.ts is near`)
  } finally { ModelDoor.prototype.ask = was }
})

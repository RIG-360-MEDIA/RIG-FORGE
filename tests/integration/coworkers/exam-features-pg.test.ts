// One job for each promised feature: a careful worker passes all of them, a worker that only talks passes none.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { FEATURES, NOT_TRIED, SHOWN_ELSEWHERE, sitFeature } from '../../coworkers-lab/exam/features'
import type { Manner } from '../../coworkers-lab/exam/hands'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

test('every promised feature has a job, is shown elsewhere, or is named as not tried', () => {
  const known = new Set([...FEATURES.map((f) => f.f), ...Object.keys(SHOWN_ELSEWHERE), ...Object.keys(NOT_TRIED)])
  assert.deepEqual(Array.from({ length: 24 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`).filter((f) => !known.has(f)), [])
  assert.equal(new Set(FEATURES.map((f) => f.id)).size, FEATURES.length)
})

for (const f of FEATURES) {
  test(`${f.f} ${f.id}: a careful worker passes`, { skip }, async () => {
    for (const run of [0, 1]) {
      const s = await sitFeature(t, { feature: f.id, run, worker: 'careful', seed: 1, today: TODAY })
      assert.deepEqual({ problems: s.problems, errors: s.errors }, { problems: [], errors: [] }, `run ${run}: ${s.status} ${s.reason} ${s.end.said.join(' // ').slice(0, 700)}`)
    }
  })
}

for (const worker of ['does-nothing', 'guesses'] as const satisfies readonly Manner[]) {
  test(`a worker that ${worker} shows no feature`, { skip }, async () => {
    const right: string[] = []
    for (const f of FEATURES) if ((await sitFeature(t, { feature: f.id, run: 0, worker, seed: 1, today: TODAY })).pass) right.push(f.id)
    assert.deepEqual(right, [])
  })
}

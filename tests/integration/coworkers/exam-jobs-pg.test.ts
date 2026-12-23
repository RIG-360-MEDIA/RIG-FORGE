// The exam itself is tested here: a careful worker passes every job, and workers that cheat do not.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { KINDS, sitJob, type ExamArm } from '../../coworkers-lab/exam/jobs'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

for (const kind of KINDS) {
  test(`${kind.id}: a careful worker passes in every arm`, { skip }, async () => {
    const arms: ExamArm[] = ['team', 'alone', ...(kind.straight ? ['straight' as const] : [])]
    for (const [i, arm] of arms.entries()) {
      for (const run of [i, i + 1]) {
        const s = await sitJob(t, { kind: kind.id, run, arm, worker: 'careful', seed: 1, today: TODAY })
        assert.deepEqual({ problems: s.problems, errors: s.errors }, { problems: [], errors: [] }, `${arm} run ${run}: ${s.status} ${s.reason} ${s.end.answer.slice(0, 600)}`)
      }
    }
  })
}

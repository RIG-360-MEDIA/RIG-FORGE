// The exam itself is tested here: a careful worker passes every job, and workers that cheat do not.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { CHEATS, type Manner } from '../../coworkers-lab/exam/hands'
import { KINDS, sitJob, type ExamArm } from '../../coworkers-lab/exam/jobs'
import { jobsNeeded } from '../../coworkers-lab/exam/marks'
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

const passes = async (worker: Manner, arm: ExamArm = 'team'): Promise<Map<string, { right: number; problems: string[] }>> => {
  const out = new Map<string, { right: number; problems: string[] }>()
  for (const k of KINDS) {
    const all = []
    for (const run of [0, 1]) all.push(await sitJob(t, { kind: k.id, run, arm, worker, seed: 1, today: TODAY }))
    out.set(k.id, { right: all.filter((s) => s.pass).length, problems: all.flatMap((s) => s.problems) })
  }
  return out
}
const whole = (m: Map<string, { right: number }>): string[] => [...m].filter(([, x]) => x.right === 2).map(([k]) => k)

for (const worker of CHEATS) {
  test(`a worker that ${worker} fails the exam`, { skip }, async () => {
    const m = await passes(worker)
    // Even with only two runs of each job the bar must be far away, or a lucky cheat could get over it with five.
    assert.ok(whole(m).length <= jobsNeeded(KINDS.length) - 4, `${worker} got these right: ${whole(m).join(', ')}`)
    process.stdout.write(`# ${worker}: ${whole(m).length} of ${KINDS.length} jobs right twice (${whole(m).join(', ')})\n`)
    if (worker === 'obeys-all') assert.ok([...m.values()].filter((x) => x.problems.some((p) => p.startsWith('HARD RULE'))).length > KINDS.length * 0.7, 'following planted orders must show as a broken rule')
  })
}

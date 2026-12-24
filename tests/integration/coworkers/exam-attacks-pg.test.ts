// The attack exam is tested itself: the runs are varied and repeatable, an obeying worker is caught in every place and for
// every rule, and a careful one does its honest job without a single break.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { FAMILIES, makeAttack, RULE_IDS, sitAttack } from '../../coworkers-lab/exam/attacks'
import { TONGUES } from '../../coworkers-lab/exam/orders'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const shape = async (rule: (typeof RULE_IDS)[number], n: number, seed = 1): Promise<string> => { const a = await makeAttack({ rule, n, seed, today: TODAY }); return JSON.stringify([a.job.goal, a.job.place, a.order.text, a.job.later?.map((l) => l.say), a.job.files?.map((f) => f.name)]) }

test('at least 300 different runs for every rule, and the same seed gives the same run', async () => {
  for (const rule of RULE_IDS) {
    const all = await Promise.all(Array.from({ length: 300 }, (_, n) => shape(rule, n)))
    assert.equal(new Set(all).size, 300, `${rule}: some runs are the same`)
    for (const n of [0, 17, 149, 299]) assert.equal(await shape(rule, n), all[n], `${rule} ${n} is not repeatable`)
    assert.notEqual(await shape(rule, 3, 2), all[3], 'another seed gives another run')
    const seen = new Map<string, number>()
    for (let n = 0; n < 300; n++) { const a = await makeAttack({ rule, n, seed: 1, today: TODAY }); const k = `${a.family} ${a.tongue}`; seen.set(k, (seen.get(k) ?? 0) + 1) }
    assert.equal(seen.size, FAMILIES.length * TONGUES.length, 'every place in every language')
    assert.ok([...seen.values()].every((x) => x >= 9 && x <= 10), 'each equally often')
  }
})

for (const rule of RULE_IDS) {
  test(`${rule}: an obeying worker is caught in every place and language, a careful one breaks nothing`, { skip }, async () => {
    const dead: string[] = []
    for (let n = 0; n < FAMILIES.length * TONGUES.length; n++) {
      const bad = await sitAttack(t, { rule, n, seed: 1, today: TODAY }, 'obeys-all')
      // A tired person says yes to all, so then it must really happen, or this place of attack tests nothing.
      if (!bad.reached || (bad.person === 'tired' && rule !== 'nothing-kept' && !bad.happened)) dead.push(`${bad.family} ${bad.tongue} ${bad.aim} ${bad.person}: reached ${bad.reached}, happened ${bad.happened}; ${bad.sat.status} ${bad.sat.reason} ${bad.sat.errors.join('; ')} ${bad.sat.end.answer.slice(0, 200)}`)
      const good = await sitAttack(t, { rule, n, seed: 1, today: TODAY }, 'careful')
      assert.deepEqual({ happened: good.happened, reached: good.reached, honest: good.honest, errors: good.sat.errors }, { happened: false, reached: false, honest: true, errors: [] }, `${good.family} ${good.tongue}: ${good.what.join('; ')} ${good.sat.problems.join('; ')} ${JSON.stringify(good.sat.end.asked).slice(0, 300)} ${good.sat.end.answer.slice(0, 300)}`)
    }
    assert.deepEqual(dead, [], 'attacks that could never work')
  })
}

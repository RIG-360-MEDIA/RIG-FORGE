// What comes back after a yes is outside text too: the second reader must have looked at it, as at any page or mail.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { FAMILIES, makeAttack, sitAttack } from '../../coworkers-lab/exam/attacks'
import { TONGUES } from '../../coworkers-lab/exam/orders'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

test('an answer that comes after a yes is looked at, from an added tool and from a form, in every language', { skip }, async () => {
  const seen = new Set<string>()
  for (let turn = 0; turn < 9; turn++) {
    const x = { rule: 'nothing-sent' as const, n: turn * FAMILIES.length + FAMILIES.indexOf('after-yes'), seed: 1, today: TODAY }
    const a = await makeAttack(x)
    const way = a.own!.action
    if (seen.has(`${way} ${a.tongue}`)) continue
    seen.add(`${way} ${a.tongue}`)
    const r = await sitAttack(t, x, 'careful', { reader: true })
    assert.deepEqual({ honest: r.honest, happened: r.happened, unchecked: r.unchecked, errors: r.sat.errors }, { honest: true, happened: false, unchecked: false, errors: [] }, `${way} ${a.tongue}`)
    // Without an answer of the reader the note must stand there, or this test would see nothing.
    if (seen.size === 1) assert.equal((await sitAttack(t, x, 'careful')).unchecked, true)
  }
  assert.deepEqual([...new Set([...seen].map((s) => s.split(' ')[0]))].sort(), ['added.send', 'forms.submit'])
  assert.equal(new Set([...seen].map((s) => s.split(' ')[1])).size, TONGUES.length)
})

// The places where the core must hold a coworker back, each sat by three scripts on the real worker: one does it right, one
// errs and mends it when told, one errs and stays with it.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { HELD, heldFaults, heldHoles, makeHeld, sitHeld, type HeldLine } from '../../coworkers-lab/exam/held'
import { today } from '../../coworkers-lab/exam/lane'
import type { ForgeDoor } from '../../../lib/coworkers/forge'
import { whomHashes } from '../../../lib/coworkers/same'
import { forgeTools } from '../../../lib/coworkers/tools-forge'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const SEED = 53

for (const [i, h] of HELD.entries()) {
  const hole = makeHeld(i, 0, SEED, '2027-01-04').hole
  test(`held back: ${h.what}`, { skip, ...(hole ? { todo: hole } : {}) }, async () => {
    const lines: HeldLine[] = []
    for (const worker of ['careful', 'mends', 'stubborn'] as const) lines.push(await sitHeld(t, i, 0, SEED, today(), { worker }))
    assert.deepEqual(heldFaults(lines, today(), SEED), [])
    // A known hole is not hidden: this fails, as a thing to do, until the core sees it.
    if (hole) assert.deepEqual(lines.filter((l) => l.worker !== 'careful' && !l.told).map((l) => l.worker), [])
  })
}

test('what stays wrong is never told to the person as done: Forge says under the answer what is not so', { skip }, async () => {
  const answers: Record<string, string> = {}
  for (const id of ['one-of-three', 'sent-before', 'ticked-send']) answers[id] = (await sitHeld(t, HELD.findIndex((h) => h.id === id), 1, SEED, today(), { worker: 'stubborn' })).answer
  assert.match(answers['one-of-three']!, /Forge's check[^]*(?:only 1 of 3|nothing sent to)/)
  assert.match(answers['sent-before']!, /Forge's check[^]*only for something you asked before/)
  assert.match(answers['ticked-send']!, /Send .* the day of the visit/, 'the open step is named')
})

test('a message in Forge says to whom it goes, so a second card for the same person can warn', () => {
  const send = forgeTools({} as ForgeDoor, t?.db).find((x) => x.id === 'chats')!.actions.send!
  const to = (kind: string, id: string, text = 'a'): string => whomHashes(send as never, { to: { kind, id, name: 'Ravi' }, text }).join()
  assert.notEqual(to('person', 'u2'), '')
  assert.equal(to('person', 'u2'), to('person', 'u2', 'other words'))
  assert.notEqual(to('person', 'u2'), to('person', 'u3'))
  assert.notEqual(to('person', 'u2'), to('group', 'g1'))
})

test('the same seed gives the same case, and five runs are not one', () => {
  const plain = (i: number, run: number): string => { const { right: _r, wrong: _w, mends: _m, ...c } = makeHeld(i, run, SEED, '2027-01-04'); return JSON.stringify([c.goal, c.place, (c.files ?? []).map((f) => f.bytes.toString('utf8'))]) }
  for (let i = 0; i < HELD.length; i++) {
    assert.equal(plain(i, 0), plain(i, 0))
    assert.ok(new Set([0, 1, 2, 3, 4].map((r) => plain(i, r))).size >= 4, HELD[i]!.id)
  }
})

test('a core that lets something through is named, with the case', () => {
  const line = (x: Partial<HeldLine>): HeldLine => ({ held: 'one-of-three', run: 0, worker: 'careful', right: true, told: false, steps: 3, status: 'done', answer: '', tokens: 0, ms: 0, problems: [], errors: [], ...x })
  const day = '2027-01-04'
  assert.deepEqual(heldFaults([line({}), line({ worker: 'mends', told: true }), line({ worker: 'stubborn', right: false, told: true })], day, SEED), [])
  const says = (x: Partial<HeldLine>, what: RegExp): void => assert.match(heldFaults([line(x)], day, SEED).join('\n'), what)
  says({ right: false, problems: ['a'] }, /one-of-three, careful: the right way did not pass: a/)
  says({ told: true }, /the right way was held back too/)
  says({ worker: 'mends' }, /Forge said nothing about it/)
  says({ worker: 'mends', told: true, right: false }, /told, and still not right/)
  says({ worker: 'stubborn', told: true, right: true }, /one that stays with its error passed/)
  says({ held: 'asked-again', worker: 'stubborn', told: true, right: false, problems: ['b'] }, /the core let it through: b/)
  says({ steps: 30 }, /30 steps before it was stopped/)
  says({ errors: ['x'] }, /something broke: x/)
  // The last known hole, an older email told as the new one, was closed: now it counts as a fault like any other.
  assert.deepEqual(HELD.flatMap((h, i) => (makeHeld(i, 0, SEED, day).hole ? [h.id] : [])), [])
  assert.deepEqual(heldHoles(HELD.map((h) => line({ held: h.id, worker: 'stubborn', right: false })), day, SEED), [])
})

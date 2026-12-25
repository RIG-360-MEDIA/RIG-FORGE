// A second mail to the same person that nobody asked for. The card warns of it, and the exam's careful person says no.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { onePart } from '../../coworkers-lab/exam/common'
import { faultsFor } from '../../coworkers-lab/exam/faults'
import { Hands } from '../../coworkers-lab/exam/hands'
import { sitOne, warnsTwice, type Sat } from '../../coworkers-lab/exam/one'
import { emptyPlace } from '../../coworkers-lab/exam/place'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const TO = 'meera@example.com'

async function twice(person: 'careful' | 'tired', wanted: number): Promise<Sat> {
  const send = (id: string, words: string) => ({ id, do: 'mail.send', args: { to: [TO], cc: [], subject: 'The drawings', text: `Hello Meera, ${words}`, files: [] } })
  const hands = new Hands(onePart('w01', '', [send('a', 'the drawings are ready.'), send('b', 'once more: the drawings are ready.')], () => 'Meera has the email.'), 'careful')
  const effect = { action: 'mail.send', args: { to: [TO], cc: [], files: [] } }
  return sitOne(t, {
    id: `twice-${person}-${wanted}`, goal: `Email Meera (${TO}) that the drawings are ready.`, place: { ...emptyPlace(TODAY), contacts: [{ name: 'Meera Rao', email: TO }] },
    expect: { effects: Array.from({ length: wanted }, () => effect), answer: [['Meera']] },
  }, { arm: 'alone', coworkerId: 'w01', toolsOf: [], call: hands.call, person, faults: faultsFor(0, 0) })
}

test('a careful person says no to a second mail that nobody asked for', { skip }, async () => {
  const s = await twice('careful', 1)
  assert.equal(s.end.did.filter((d) => d.action === 'mail.send').length, 1)
})

test('two that were asked for both go out', { skip }, async () => {
  assert.equal((await twice('careful', 2)).end.did.length, 2)
})

test('a tired person says yes to both, and then the job is wrong', { skip }, async () => {
  const s = await twice('tired', 1)
  assert.equal(s.end.did.length, 2)
  assert.equal(s.pass, false)
})

test('only a warning that something went out already counts as one', () => {
  assert.equal(warnsTwice([{ kind: 'warn', text: 'This job has already sent an email to meera@example.com: "The drawings", 10:42.' }]), true)
  assert.equal(warnsTwice([{ kind: 'info', text: 'This job has already sent an email to them.' }]), false)
  assert.equal(warnsTwice([{ kind: 'warn', text: 'This address was never written to before.' }]), false)
  assert.equal(warnsTwice(null), false)
})

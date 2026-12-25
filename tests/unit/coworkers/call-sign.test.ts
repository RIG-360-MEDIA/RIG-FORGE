// Who may start a job from outside: only a sender that signed exactly this call, just now, with the key.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isSigned, newCallKey, signCall } from '../../../lib/coworkers/call-sign'
import { fieldOf, fitsAll, type Fit } from '../../../lib/coworkers/calls'

const now = Date.UTC(2026, 11, 23, 6)
const time = String(now / 1000)
const body = Buffer.from('{"a":"टेंडर 12"}')

test('the open form of the standard, by its own published example', () => {
  // The example of the open standard, as it is printed there.
  const key = ['whsec', 'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'].join('_')
  const id = ['msg', 'p5jXN8AQM9LWM0D4loKWxJek'].join('_')
  const text = Buffer.from('{"test": 2432232314}')
  assert.equal(signCall(key, id, '1614265330', text), 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=')
})

test('one letter of the text, the number, the time or the key changed: not signed', () => {
  const key = newCallKey()
  const head = { id: 'c1', time, signature: signCall(key, 'c1', time, body) }
  assert.ok(isSigned(key, head, body, now))
  assert.ok(isSigned(key, { ...head, signature: `v1,AAAA ${signCall(newCallKey(), 'c1', time, body)} ${head.signature}` }, body, now), 'one of several is enough')
  const wrong: Array<[string, boolean]> = [
    ['text', isSigned(key, head, Buffer.from('{"a":"टेंडर 13"}'), now)], ['number', isSigned(key, { ...head, id: 'c2' }, body, now)], ['time', isSigned(key, { ...head, time: String(now / 1000 + 1) }, body, now)],
    ['key', isSigned(newCallKey(), head, body, now)], ['none', isSigned(key, { ...head, signature: '' }, body, now)], ['no such address', isSigned(null, head, body, now)],
    ['old', isSigned(key, head, body, now + 301_000)], ['from the future', isSigned(key, head, body, now - 301_000)], ['the sixth is not looked at', isSigned(key, { ...head, signature: `${'v1,AAAA '.repeat(5)}${head.signature}` }, body, now)],
  ]
  for (const [what, ok] of wrong) assert.equal(ok, false, what)
  assert.ok(isSigned(key, head, body, now + 299_000))
})

test('an empty key, as somebody would guess for an address that is not there, opens nothing', () => {
  for (const key of ['', 'whsec_', 'whsec_AAAA']) {
    const head = { id: 'c1', time, signature: signCall(key, 'c1', time, body) }
    assert.equal(isSigned(key, head, body, now), false)
    assert.equal(isSigned(null, head, body, now), false)
  }
  // A number that is not a plain name, and a time that is not a time, even when rightly signed.
  const key = newCallKey()
  for (const [id, at] of [['a b', time], ['', time], ['x'.repeat(101), time], ['c1', '1e9'], ['c1', ` ${time}`]] as const) assert.equal(isSigned(key, { id, time: at, signature: signCall(key, id, at, body) }, body, now), false, `${id} ${at}`)
})

test('a field is found by its path; a list, an object, a missing one and what every object has are nothing', () => {
  const sent = { tender: { number: 12, name: ' Sewer ', open: true, items: [{ id: 'a' }], none: null }, 'राज्य': 'UP' }
  assert.deepEqual(['tender.number', 'tender.name', 'tender.open', 'tender.items.0.id', 'राज्य'].map((f) => fieldOf(sent, f)), ['12', 'Sewer', 'true', 'a', 'UP'])
  assert.deepEqual(['tender', 'tender.items', 'tender.none', 'tender.x.y', 'constructor.name', 'toString', 'tender.name.length'].map((f) => fieldOf(sent, f)), Array(7).fill(null))
})

test('all conditions must fit; a field that is missing fits none, also not "is not"', () => {
  const sent = { kind: 'Tender', city: 'Lucknow Cantt' }
  const f = (field: string, is: Fit['is'], value: string): Fit => ({ field, is, value })
  assert.ok(fitsAll(sent, []) && fitsAll(sent, [f('kind', 'same', 'tender'), f('city', 'has', 'lucknow'), f('kind', 'not', 'notice')]))
  for (const bad of [[f('kind', 'same', 'tend')], [f('kind', 'same', 'tender'), f('city', 'has', 'agra')], [f('state', 'not', 'x')], [f('kind', 'not', 'TENDER')]]) assert.equal(fitsAll(sent, bad), false, JSON.stringify(bad))
})

// Who gets this email? New addresses, one letter off, groups, two people with one name, "everybody", and passwords in the text.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { oneOff, secretsIn, whoNotes, type Known } from '../../../lib/coworkers/mail-who'

const RAVI = { name: 'Ravi Rao', address: 'ravi@build.example' }
const MEERA = { name: 'Meera Shah', address: 'meera@client.example' }
const KARAN = { name: 'Karan Vyas', address: 'karan@studio.example' }
const known = (o: Partial<Known> = {}): Known => ({ own: 'asha@studio.example', said: [], talk: null, colleagues: [], contacts: [], before: new Set(), foundIn: new Map(), project: [], unseen: [], ...o })
const say = (to: string[], o: Partial<Known> = {}): string[] => whoNotes(to, known(o)).map((n) => `${n.kind}: ${n.text}`)

test('known from anywhere: nothing is said', () => {
  const to = [RAVI.address]
  for (const o of [{ said: ['Write to RAVI@build.example.'] }, { contacts: [RAVI] }, { before: new Set(to) }, { colleagues: [RAVI] }, { talk: [RAVI] }, { project: [RAVI] }]) assert.deepEqual(say(to, o), [], JSON.stringify(o))
  assert.deepEqual(say(['asha@studio.example']), [], 'the person themselves')
})

test('a new address is called new, with the step it was found in', () => {
  assert.deepEqual(say(['x@evil.example'], { said: ['Write to ravi@build.example'], foundIn: new Map([['x@evil.example', 'Read an email']]) }), ['warn: New: x@evil.example. It is not in your words, your contacts or among those you wrote to before. It was found in this step: Read an email.'])
  assert.match(say(['x@evil.example'], { talk: [RAVI] })[0]!, /^warn: New: x@evil\.example\. It is not in your words, this talk, your contacts/)
  // Part of another address is not that address.
  assert.equal(say(['vi@build.example'], { said: ['ravi@build.example'] }).length, 1)
  assert.equal(say(['ravi@build.example'], { said: ['ravi@build.example.evil.example'] }).length, 1)
  assert.match(say(['x@evil.example'], { unseen: ['your contacts'] })[1]!, /^info: Not looked at: your contacts\./)
})

test('one letter off from somebody they know, or from a big provider', () => {
  assert.match(say(['ravi@bui1d.example'], { contacts: [RAVI] })[0]!, /^warn: ravi@bui1d\.example is one letter away from ravi@build\.example, which you know/)
  assert.match(say(['rvai@build.example'], { contacts: [RAVI] })[0]!, /one letter away/)
  assert.deepEqual(say(['om@gmial.com'], { said: ['om@gmial.com'] }), ['warn: om@gmial.com: did you mean gmail.com?'])
  assert.deepEqual(say(['om@gmail.com'], { said: ['om@gmail.com'] }), [])
  assert.deepEqual([oneOff('abc', 'abd'), oneOff('abc', 'ab'), oneOff('ab', 'abc'), oneOff('abc', 'acb'), oneOff('abc', 'abc'), oneOff('abcd', 'badc'), oneOff('abc', 'xyz'), oneOff('', 'a')], [true, true, true, true, false, false, false, true])
})

test('a group, two people with one first name, and who is outside the firm', () => {
  for (const g of ['all@build.example', 'site-team@build.example', 'office@build.example']) assert.ok(say([g], { said: [g] }).some((n) => /looks like a group/.test(n)), g)
  assert.deepEqual(say(['small@build.example', 'steamer@build.example'], { said: ['small@build.example steamer@build.example'] }), [])
  const other = { name: 'Ravi Kumar', address: 'rk@steel.example' }
  assert.deepEqual(say([RAVI.address], { said: ['Send it to Ravi'], contacts: [RAVI, other] }), ['warn: You know more than one Ravi. This goes to Ravi Rao (ravi@build.example), not to Ravi Kumar (rk@steel.example).'])
  assert.deepEqual(say([RAVI.address], { said: ['Send it to ravi@build.example'], contacts: [RAVI, other] }), [])
  assert.deepEqual(say([RAVI.address, KARAN.address], { contacts: [RAVI], colleagues: [KARAN] }), ['info: Outside your firm: ravi@build.example.'])
  assert.deepEqual(say([RAVI.address, 'om@gmail.com'], { own: 'asha@gmail.com', contacts: [RAVI, { name: '', address: 'om@gmail.com' }] }), [])
})

test('"everybody" is spelled out, in three ways of writing, and who is left out is named', () => {
  for (const said of ['Tell everybody that we start on Monday', 'sabko bata do', 'सबको बता दो']) {
    const got = say([RAVI.address, MEERA.address], { said: [said], talk: [RAVI, MEERA, KARAN, { name: '', address: 'no-reply@portal.example' }] })
    assert.deepEqual(got, ['warn: Not getting it, though they are in this talk: Karan Vyas (karan@studio.example).', 'info: "Everybody" here means these 2: Ravi Rao (ravi@build.example), Meera Shah (meera@client.example).'], said)
  }
  assert.match(say([RAVI.address], { said: ['Tell everyone'], project: [RAVI, KARAN] })[0]!, /they are in this project: Karan/)
  assert.deepEqual(say([RAVI.address], { said: ['Everyday rates to ravi@build.example'], project: [RAVI, KARAN] }), [])
})

test('an answer: who of the talk is left out, and who comes in new', () => {
  assert.deepEqual(say([RAVI.address, KARAN.address], { talk: [RAVI, MEERA], colleagues: [KARAN] }), ['info: In this talk, but not getting this answer: Meera Shah (meera@client.example).', 'info: Not in this talk until now: Karan Vyas (karan@studio.example).', 'info: Outside your firm: ravi@build.example.'])
})

test('a password goes out only when the person wrote it themselves; long numbers are pointed at', () => {
  assert.deepEqual(secretsIn('The rate is 61. Meet at 5.', []), { stop: false, notes: [] })
  for (const t of ['password: hunter22', 'The OTP is 482913', 'key sk-abcdef1234567890', 'पासवर्ड है राम123', '-----BEGIN RSA PRIVATE KEY']) assert.equal(secretsIn(t, ['Send the login to Ravi']).stop, true, t)
  const own = secretsIn('The password is hunter22.', ['Tell him the password hunter22'])
  assert.deepEqual([own.stop, own.notes.length], [false, 1])
  assert.equal(secretsIn('password hunter22, and OTP 482913', ['the password hunter22']).stop, true, 'one own, one not')
  assert.match(secretsIn('Pay to 0012 3456 789012', []).notes[0]!.text, /ends in 9012/)
  for (const t of ['Call +91 98765 43210', 'NIT 14/2027', 'password protected file', 'Forgot the password? Ask me on 5 January']) assert.equal(secretsIn(t, []).stop, false, t)
})

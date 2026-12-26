// The switch of the new chat engine: off unless it says "on", and never on for
// an organisation that has no entry of its own.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chatIsOn, doorFor } from '../../../lib/rag/forge-door/config'
import { ENV } from './fake-door'

function quietly<T>(run: () => T): { value: T; lines: string[] } {
  const lines: string[] = []
  const old = console.error
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
  try { return { value: run(), lines } } finally { console.error = old }
}

test('off unless FORGE_DOOR is exactly "on"', () => {
  for (const v of [undefined, '', 'off', '1', 'true', 'yes', 'ON!', 'onn']) assert.equal(doorFor('org-a', { ...ENV, FORGE_DOOR: v }), null, String(v))
  assert.equal(doorFor('org-a', { ...ENV, FORGE_DOOR: ' on ' })?.firm, 'firm_one')
})

test('an organisation without an entry never gets a door, whatever its name', () => {
  for (const org of ['org-c', '', 'toString', '__proto__', 'constructor']) assert.equal(doorFor(org, ENV), null, org)
})

test('two organisations get their own firm and key', () => {
  const a = doorFor('org-a', ENV)!
  const b = doorFor('org-b', ENV)!
  assert.equal(a.firm, 'firm_one')
  assert.equal(b.firm, 'firm_two')
  assert.notEqual(a.key, b.key)
})

test('the address: FORGE_DOOR_URL, else the office connector with /door, else no door', () => {
  assert.equal(doorFor('org-a', { ...ENV, FORGE_DOOR_URL: 'https://x.example/door/' })?.base, 'https://x.example/door')
  assert.equal(doorFor('org-a', { ...ENV, FORGE_DOOR_URL: undefined, TRIJYA_NAS_BASE_URL: 'https://nas.example/' })?.base, 'https://nas.example/door')
  assert.equal(doorFor('org-a', { ...ENV, FORGE_DOOR_URL: undefined }), null)
})

test('a broken map is off for everybody, with one line in the log that does not show the value', () => {
  const secret = 'very-secret-value-one'
  for (const broken of [
    `{"org-a": {"firm": "firm_one", "key": "${secret}"`,
    `["${secret}"]`,
    JSON.stringify({ 'org-a': { firm: 'firm_one' }, 'org-b': { firm: 'firm_two', key: secret } }),
    JSON.stringify({ 'org-a': { firm: 'firm one\r\nx', key: secret } }),
  ]) {
    const { value, lines } = quietly(() => [doorFor('org-a', { ...ENV, FORGE_DOOR_FIRMS: broken }), doorFor('org-b', { ...ENV, FORGE_DOOR_FIRMS: broken })])
    assert.deepEqual(value, [null, null])
    assert.equal(lines.length, 1, 'one line, not one per question')
    assert.match(lines[0]!, /FORGE_DOOR_FIRMS/)
    assert.ok(!lines[0]!.includes(secret) && !lines[0]!.includes('firm_one'))
  }
})

test('two organisations with the same firm or the same key: nobody gets in', () => {
  for (const second of [{ firm: 'firm_one', key: 'another-key-for-tests' }, { firm: 'firm_two', key: 'key-of-firm-one-for-tests' }]) {
    const firms = JSON.stringify({ 'org-a': { firm: 'firm_one', key: 'key-of-firm-one-for-tests' }, 'org-b': second })
    const { value, lines } = quietly(() => doorFor('org-a', { ...ENV, FORGE_DOOR_FIRMS: firms }))
    assert.equal(value, null)
    assert.equal(lines.length, 1)
  }
})

test('switched on without a map: off, and said once', () => {
  const { value, lines } = quietly(() => [doorFor('org-a', { ...ENV, FORGE_DOOR_FIRMS: undefined }), doorFor('org-a', { ...ENV, FORGE_DOOR_FIRMS: undefined })])
  assert.deepEqual(value, [null, null])
  assert.equal(lines.length, 1)
})

test('the chat is on with an outside key or with the door; ASSISTANT_ENABLED switches all of it off', () => {
  const on = { ...ENV, ASSISTANT_ENABLED: 'true' }
  assert.equal(chatIsOn('org-a', false, on), true, 'our own model needs no outside key')
  assert.equal(chatIsOn('org-without-entry', false, on), false)
  assert.equal(chatIsOn('org-without-entry', true, on), true)
  assert.equal(chatIsOn('org-a', false, { ...on, FORGE_DOOR: 'off' }), false)
  assert.equal(chatIsOn('org-a', false, ENV), false, 'the switch of the owner stays the switch')
})

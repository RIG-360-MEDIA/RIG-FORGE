// Red-team RT-P0A-22: production must not silently fall behind main after a refused deploy.
import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain ESM script without types
import { driftVerdict } from '../../scripts/ops/deploy-drift.mjs'

const now = Date.parse('2026-12-15T12:00:00Z')
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const min = (m: number) => new Date(now - m * 60_000).toISOString()

test('served == main HEAD -> ok', () => {
  assert.equal(driftVerdict({ served: A, head: A, headAt: min(500), now }).ok, true)
})
test('served short prefix of main HEAD -> ok', () => {
  assert.equal(driftVerdict({ served: A.slice(0, 12), head: A, headAt: min(500), now }).ok, true)
})
test('behind main for less than the grace -> ok (deploy in progress)', () => {
  assert.equal(driftVerdict({ served: B, head: A, headAt: min(30), now, graceMinutes: 90 }).ok, true)
})
test('behind main for longer than the grace -> alert', () => {
  const v = driftVerdict({ served: B, head: A, headAt: min(120), now, graceMinutes: 90 })
  assert.equal(v.ok, false); assert.match(v.reason, /behind/)
})
test('production commit unknown -> alert', () => {
  assert.equal(driftVerdict({ served: '', head: A, headAt: min(5), now }).ok, false)
  assert.equal(driftVerdict({ served: 'abc', head: A, headAt: min(5), now }).ok, false)
})

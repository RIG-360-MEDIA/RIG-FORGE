// Plan ST0.02.04 TEST (7 fixture cases for the deploy decision).
import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain ESM script without types
import { decideDeploy, LOCK_STALE_MS } from '../../scripts/ops/deploy-decision.mjs'

const now = Date.parse('2026-12-15T10:00:00Z')
const ago = (ms: number) => new Date(now - ms).toISOString()
const run = { kind: 'bylaws', startedAt: ago(3_600_000), heartbeatAt: ago(30_000) }
const lock = { id: 'L1', kind: 'S1.02 build', holder: 't3', startedAt: ago(3_600_000), heartbeatAt: ago(60_000) }

test('1 RUNNING reindex -> refuse', () => {
  const d = decideDeploy({ now, runs: [run] })
  assert.equal(d.ok, false); assert.equal(d.code, 1)
})
test('2 build lock held -> refuse', () => {
  const d = decideDeploy({ now, locks: [lock] })
  assert.equal(d.ok, false); assert.equal(d.code, 1)
})
test('3 stale lock -> refuse with "stale" message', () => {
  const d = decideDeploy({ now, locks: [{ ...lock, heartbeatAt: ago(LOCK_STALE_MS + 1000) }] })
  assert.equal(d.ok, false); assert.ok(d.lines.some((l: string) => l.includes('stale')))
})
test('4 nothing running -> OK', () => {
  const d = decideDeploy({ now })
  assert.equal(d.ok, true); assert.equal(d.code, 0)
})
test('5 DB unreachable -> refuse', () => {
  const d = decideDeploy({ now, dbError: 'connect ETIMEDOUT' })
  assert.equal(d.ok, false); assert.equal(d.code, 2)
})
test('6 rollback of a served commit with a recorded pair, while a lock is held -> allowed, alerted', () => {
  const d = decideDeploy({ now, locks: [lock], runs: [run], rollback: { claimed: true, previouslyServed: true, pairRecorded: true } })
  assert.equal(d.ok, true); assert.equal(d.rollback, true); assert.equal(d.alert, true)
})
test('7 NEW commit marked rollback (unchanged config_hash, never served) -> refused', () => {
  const d = decideDeploy({ now, rollback: { claimed: true, previouslyServed: false, pairRecorded: true } })
  assert.equal(d.ok, false); assert.equal(d.code, 1)
})
test('stale reindex run alone does not refuse (interrupted run, as before)', () => {
  const d = decideDeploy({ now, runs: [{ ...run, heartbeatAt: ago(11 * 60_000) }] })
  assert.equal(d.ok, true)
})

// Red-team RT-P0A-03 and -23: the lock check fails closed when it cannot see the lock table.
test('RT-P0A-03: lock table present but the sentinel row is invisible (RLS, no policy) -> refuse', () => {
  const d = decideDeploy({ now, lockTable: { present: true, sentinelVisible: false, required: true } })
  assert.equal(d.ok, false); assert.equal(d.code, 2); assert.ok(d.lines.some((l: string) => l.includes('sentinel')))
})
test('RT-P0A-23: lock table required but missing -> refuse', () => {
  const d = decideDeploy({ now, lockTable: { present: false, sentinelVisible: false, required: true } })
  assert.equal(d.ok, false); assert.equal(d.code, 2)
})
test('RT-P0A-23: lock table not required (pre OWN-08, box scripts) and missing -> note, OK', () => {
  const d = decideDeploy({ now, lockTable: { present: false, sentinelVisible: false, required: false } })
  assert.equal(d.ok, true); assert.ok(d.lines.some((l: string) => l.includes('not present')))
})
test('lock table present, sentinel visible, nothing held -> OK', () => {
  assert.equal(decideDeploy({ now, lockTable: { present: true, sentinelVisible: true, required: true } }).ok, true)
})

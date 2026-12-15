import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { applyMonAction, checkMonItems, compareLegs, decideMonAction, oneSidedMcNemar, runMonLeg, type LegDeps, type LegResult, type MonAsk, type MonItem, type MonRow } from '../../scripts/eval/mon-run'
import { evalSigner, signEvalRequest } from '../../scripts/eval/eval-sign'

const items: MonItem[] = Array.from({ length: 6 }, (_, i) => ({
  id: `m${i}`, question: `q${i}`, language: 'en', slots: { state: 'Bihar' }, required_slots: [], route: i % 2 ? 'chat' : 'bylaws-tab',
}))
const ok: MonAsk = { status: 200, kind: 'answer', provider: 'openai', model: 'm-1', text: 'x' }
const snap = (h = 'C1') => ({ code_tree_hash: 'T1', config_hash: h, at: '2026-12-15T00:00:00Z' })

function deps(asks: Array<MonAsk | Error>, extra: Partial<LegDeps> = {}) {
  const sleeps: number[] = []
  const asked: string[] = []
  let i = 0
  const d: LegDeps = {
    leg: 'production', configStatus: async () => snap(), sleep: async (ms) => { sleeps.push(ms) }, score: () => 'correct',
    ask: async (item) => { asked.push(item.id); const a = asks[Math.min(i++, asks.length - 1)]!; if (a instanceof Error) throw a; return a },
    ...extra,
  }
  return { d, sleeps, asked }
}

test('one request at a time with a 20 s gap; start and end config-status recorded', async () => {
  const { d, sleeps } = deps([ok])
  const r = await runMonLeg(items, d)
  assert.equal(r.rows.length, 6)
  assert.deepEqual(sleeps, [20_000, 20_000, 20_000, 20_000, 20_000])
  assert.equal(r.start.config_hash, 'C1')
  assert.equal(r.end?.config_hash, 'C1')
  assert.equal(r.aborted, null)
})

test('a rejected signature (401) aborts the run at once (fail closed)', async () => {
  const { d, asked } = deps([ok, { ...ok, status: 401, kind: 'error', evalRejected: 'invalid' }, ok])
  const r = await runMonLeg(items, d)
  assert.deepEqual(asked, ['m0', 'm1'])
  assert.match(r.aborted!.reason, /signature rejected \(401, invalid\)/)
})

test('HTTP 429 aborts', async () => {
  const { d, asked } = deps([{ ...ok, status: 429, kind: 'error' }])
  const r = await runMonLeg(items, d)
  assert.deepEqual(asked, ['m0'])
  assert.equal(r.aborted!.reason, 'HTTP 429')
})

test('3 consecutive provider errors abort; a success in between resets the count', async () => {
  const err: MonAsk = { ...ok, status: 200, kind: 'error' }
  const a = await runMonLeg(items, deps([err, err, ok, err, new Error('boom'), { ...ok, status: 502 }]).d)
  assert.match(a.aborted!.reason, /3 consecutive provider errors/)
  assert.equal(a.rows.length, 6)
  assert.equal(a.rows[4]!.error, 'request failed')
})

test('resumable by item id: done items are not sent again', async () => {
  const { d, asked } = deps([ok], { done: new Set(['m0', 'm1', 'm2']) })
  const r = await runMonLeg(items, d)
  assert.deepEqual(asked, ['m3', 'm4', 'm5'])
  assert.equal(r.rows.length, 3)
})

const leg = (l: 'production' | 'off-production', outcomes: Array<MonRow['outcome']>, h = 'C1', variant = false): LegResult => ({
  leg: l, start: snap(h), end: snap(h), aborted: null,
  rows: outcomes.map((o, i) => ({ id: `m${i}`, leg: l, route: 'chat', variant: variant ? 'typo' : null, status: 200, kind: 'answer', provider: 'p', model: 'm', outcome: o })),
})

test('legs are compared only when every config_hash matches (else invalid, never a signal)', () => {
  const c = compareLegs(leg('production', ['wrong']), leg('off-production', ['correct'], 'C2'))
  assert.equal(c.valid, false)
  assert.match(c.reason!, /config_hash differs/)
  assert.equal(c.signal, false)
  const unknown = { ...leg('production', ['wrong']), end: { ...snap(), config_hash: 'unknown' } }
  assert.equal(compareLegs(unknown, leg('off-production', ['correct'])).valid, false)
})

test('one-sided exact McNemar for a drop', () => {
  assert.equal(oneSidedMcNemar(0, 0), 1)
  assert.ok(Math.abs(oneSidedMcNemar(7, 0) - 1 / 128) < 1e-12)
  assert.ok(Math.abs(oneSidedMcNemar(0, 7) - 1) < 1e-12)
  assert.ok(Math.abs(oneSidedMcNemar(9, 1) - 11 / 1024) < 1e-12)
})

test('variants are counted separately from base items', () => {
  const prod = leg('production', Array(8).fill('wrong'))
  const off = leg('off-production', Array(8).fill('correct'))
  const pv = { ...prod, rows: [...prod.rows, ...leg('production', ['wrong'], 'C1', true).rows.map((r) => ({ ...r, id: 'v0' }))] }
  const ov = { ...off, rows: [...off.rows, ...leg('off-production', ['correct'], 'C1', true).rows.map((r) => ({ ...r, id: 'v0' }))] }
  const c = compareLegs(pv, ov)
  assert.equal(c.base!.n, 8)
  assert.equal(c.variants!.n, 1)
  assert.equal(c.signal, true, '8 drops, 0 gains: p = 1/256 < 0.01')
})

test('confirm logic: signal + confirmed -> rollback; signal alone -> confirming run dispatched the same day, no rollback; no signal -> nothing', async () => {
  const signal = compareLegs(leg('production', Array(8).fill('wrong')), leg('off-production', Array(8).fill('correct')))
  const none = compareLegs(leg('production', ['correct']), leg('off-production', ['correct']))
  const calls: string[] = []
  const hooks = { dispatchConfirm: async (at: string) => { calls.push(`dispatch@${at}`) }, rollback: async () => { calls.push('rollback') }, setFreeze: async (on: boolean) => { calls.push(`freeze:${on}`) } }
  const now = () => Date.parse('2026-12-20T21:00:00Z')

  await applyMonAction(decideMonAction('scheduled', signal), 'scheduled', hooks, now)
  assert.deepEqual(calls, ['freeze:true', 'dispatch@2026-12-20T21:00:00.000Z'])

  calls.length = 0
  await applyMonAction(decideMonAction('confirming', signal), 'confirming', hooks, now)
  assert.deepEqual(calls, ['freeze:true', 'rollback'])

  calls.length = 0
  await applyMonAction(decideMonAction('confirming', none), 'confirming', hooks, now)
  assert.deepEqual(calls, ['freeze:false'], 'not confirmed: no rollback, freeze lifted')

  calls.length = 0
  await applyMonAction(decideMonAction('scheduled', none), 'scheduled', hooks, now)
  assert.deepEqual(calls, [])
})

test('under D-24 = no, NAS items are refused', () => {
  assert.throws(() => checkMonItems([...items, { ...items[0]!, id: 'n1', route: 'nas' }], { d24: 'no' }), /NAS item/)
  assert.doesNotThrow(() => checkMonItems(items, { d24: 'no' }))
})

test('the I-10 signature format is pinned (must match lib/eval-traffic/verify.ts of PR #42)', () => {
  // HMAC-SHA256("k".repeat(32), "run-1|1734300000|sha256("{}")|n1")
  assert.equal(signEvalRequest('k'.repeat(32), 'run-1', '1734300000', '{}', 'n1'), 'e25f55429032769b2e2d43c2bc2381ca3f4b689fdd506f224925842f95129754')
  const h = evalSigner('k'.repeat(32), 'run-1', () => 1_734_300_000_000, () => 'n1')('{}')
  assert.deepEqual(Object.keys(h), ['X-Forge-Eval-Run', 'X-Forge-Eval-Ts', 'X-Forge-Eval-Nonce', 'X-Forge-Eval-Sig'])
  assert.equal(h['X-Forge-Eval-Ts'], '1734300000')
  assert.equal(h['X-Forge-Eval-Sig'], signEvalRequest('k'.repeat(32), 'run-1', '1734300000', '{}', 'n1'))
  assert.throws(() => evalSigner('short', 'run-1'), /too short/)
})

test('run-mon.yml template: forge-mon environment, never the holdout key, no NAS', () => {
  const y = fs.readFileSync('scripts/eval/templates/run-mon.yml', 'utf8')
  assert.match(y, /environment: forge-mon/)
  assert.ok(!/HOLDOUT_AGE_KEY|secrets\.HOLDOUT/.test(y))
  assert.match(y, /--d24 no/)
  assert.match(y, /ref: \$\{\{ vars\.EVAL_LOCK_SHA \}\}/)
})

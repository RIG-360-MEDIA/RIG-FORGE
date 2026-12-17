// The cross-check time budget: the draft is shown when the check is too slow.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { BUDGET_EXCEEDED, crossCheckBudgetMs, withBudget } from '../../lib/rag/crosscheck-budget'

const later = <T>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms))

test('a check that answers in time is used', async () => {
  assert.equal(await withBudget(later('checked', 10), 200), 'checked')
})

test('a check that is too slow gives BUDGET_EXCEEDED, and its late result is ignored', async () => {
  const t0 = Date.now()
  const out = await withBudget(later('late', 300), 40)
  assert.equal(out, BUDGET_EXCEEDED)
  assert.ok(Date.now() - t0 < 250, 'returned at the budget, not when the check finished')
})

test('a late failure is swallowed (no unhandled rejection)', async () => {
  const bad = new Promise<string>((_, rej) => setTimeout(() => rej(new Error('provider down')), 80))
  assert.equal(await withBudget(bad, 20), BUDGET_EXCEEDED)
  await later(null, 150)
})

test('a check that fails in time still fails (the caller decides)', async () => {
  await assert.rejects(withBudget(Promise.reject(new Error('no provider')), 500), /no provider/)
})

test('budget 0 means no limit', async () => {
  assert.equal(await withBudget(later('x', 60), 0), 'x')
})

test('RAG_CROSSCHECK_BUDGET_MS: default 30000, 0 off, junk falls back to the default', () => {
  const old = process.env.RAG_CROSSCHECK_BUDGET_MS
  try {
    delete process.env.RAG_CROSSCHECK_BUDGET_MS
    assert.equal(crossCheckBudgetMs(), 30000)
    process.env.RAG_CROSSCHECK_BUDGET_MS = '12000'; assert.equal(crossCheckBudgetMs(), 12000)
    process.env.RAG_CROSSCHECK_BUDGET_MS = '0'; assert.equal(crossCheckBudgetMs(), 0)
    process.env.RAG_CROSSCHECK_BUDGET_MS = 'abc'; assert.equal(crossCheckBudgetMs(), 30000)
    process.env.RAG_CROSSCHECK_BUDGET_MS = '-5'; assert.equal(crossCheckBudgetMs(), 30000)
  } finally {
    if (old === undefined) delete process.env.RAG_CROSSCHECK_BUDGET_MS; else process.env.RAG_CROSSCHECK_BUDGET_MS = old
  }
})

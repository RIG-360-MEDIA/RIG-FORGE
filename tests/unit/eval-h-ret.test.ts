// H-RET retrieval-only harness, pure parts (plan ST0.11.01, CV-07): split
// guard, resolved-gold lookup, item scoring and the HarnessResult contract the
// nightly runner reads (scripts/ops/nightly/series.ts: percentages 0-100,
// n + excluded = manifest items, n > 0).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { assertBuilderSplit, gateRow, harnessResult, HoldoutRefused, loadSplit, resolvedPathFor, scopeOf, scoreItem } from '../../lib/eval/h-ret'
import type { GoldUnit } from '../../lib/eval/retrieval-metrics'

function writeSplit(dir: string, name: string, lines: object[], extra: Record<string, unknown> = {}) {
  const body = lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
  fs.writeFileSync(path.join(dir, `${name}.jsonl`), body)
  const manifest = { split: name, class: 'dev', file: `${name}.jsonl`, items: lines.length, sha256: createHash('sha256').update(body).digest('hex'), ...extra }
  const p = path.join(dir, `${name}.manifest.json`)
  fs.writeFileSync(p, JSON.stringify(manifest))
  return p
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hret-'))

test('split guard: holdout class, holdout names, .age files and NAS-VAL are refused', () => {
  assert.throws(() => assertBuilderSplit({ split: 'BY-DEV', class: 'holdout', file: 'x.jsonl' }), HoldoutRefused)
  for (const s of ['BY-HOLD-N1', 'RES-1', 'FRESH-P1', 'MON-PROD', 'NAS-HOLD']) assert.throws(() => assertBuilderSplit({ split: s, class: 'dev', file: 'x.jsonl' }), HoldoutRefused, s)
  assert.throws(() => assertBuilderSplit({ split: 'BY-DEV', class: 'dev', file: 'x.jsonl.age' }), HoldoutRefused)
  assert.throws(() => assertBuilderSplit({ split: 'NAS-VAL', class: 'val', file: 'x.jsonl' }), HoldoutRefused)
  assert.throws(() => assertBuilderSplit({ split: 'BY-DEV', class: 'other', file: 'x.jsonl' }), HoldoutRefused)
  assert.doesNotThrow(() => assertBuilderSplit({ split: 'BY-VAL', class: 'val', file: 'x.jsonl' }))
})

test('loadSplit checks the checksum and the item count; an age-encrypted file is refused', () => {
  const dir = tmp()
  const items = [{ id: 'a', question: 'q1' }, { id: 'b', question: 'q2' }]
  const p = writeSplit(dir, 'BY-DEV', items)
  assert.equal(loadSplit(p).items.length, 2)
  fs.appendFileSync(path.join(dir, 'BY-DEV.jsonl'), JSON.stringify({ id: 'c', question: 'q3' }) + '\n')
  assert.throws(() => loadSplit(p), /sha256/)
  const m = JSON.parse(fs.readFileSync(p, 'utf8'))
  fs.writeFileSync(p, JSON.stringify({ ...m, sha256: '' }))
  assert.throws(() => loadSplit(p), /3 items, manifest says 2/)
  fs.writeFileSync(path.join(dir, 'BY-DEV.jsonl'), 'age-encryption.org/v1\n...')
  assert.throws(() => loadSplit(p), HoldoutRefused)
})

test('resolved gold path: --resolved, else the manifest field, else resolved/<collection>.jsonl next to the manifest', () => {
  const dir = tmp()
  const p = writeSplit(dir, 'BY-DEV', [{ id: 'a', question: 'q' }])
  assert.throws(() => resolvedPathFor(loadSplit(p), 'coll_v1'), /resolved gold not found/)
  fs.mkdirSync(path.join(dir, 'resolved'))
  fs.writeFileSync(path.join(dir, 'resolved', 'coll_v1.jsonl'), '')
  assert.equal(resolvedPathFor(loadSplit(p), 'coll_v1'), path.join(dir, 'resolved', 'coll_v1.jsonl'))
  const p2 = writeSplit(dir, 'BY-VAL', [{ id: 'a', question: 'q' }], { resolved: 'resolved/coll_v1.jsonl', class: 'val' })
  assert.equal(resolvedPathFor(loadSplit(p2), 'other'), path.join(dir, 'resolved', 'coll_v1.jsonl'))
  fs.writeFileSync(path.join(dir, 'mine.jsonl'), '')
  assert.equal(resolvedPathFor(loadSplit(p), 'x', path.join(dir, 'mine.jsonl')), path.join(dir, 'mine.jsonl'))
})

test('scope: one state, else the area (a comparison across states searches every state)', () => {
  assert.deepEqual(scopeOf({ id: 'a', question: 'q', case: { state: 'UP' } }), { state: 'UP' })
  assert.deepEqual(scopeOf({ id: 'a', question: 'q', case: { state: 'Bihar / Jharkhand' } }), { area: 'all-states' })
  assert.deepEqual(scopeOf({ id: 'a', question: 'q', case: { area: 'central' } }), { area: 'central' })
})

const unit = (item: string, ids: string[], n = 0): GoldUnit => ({ item_id: item, unit: n, class: ids.length ? 'intact' : 'text-absent', point_ids: ids, file: 'up.pdf', page: 4 })

test('HarnessResult: percentages with CIs clustered by base item; R@k only up to the depth; n + excluded = items', () => {
  const outcomes = [
    scoreItem({ id: 'q1', question: 'x' }, [unit('q1', ['g1'])], [{ id: 'g1' }, { id: 'z' }], [{ id: 'g1' }]),
    scoreItem({ id: 'q1--hi', question: 'x' }, [unit('q1--hi', ['g1'])], [{ id: 'z' }, { id: 'g1' }], [{ id: 'z' }]),
    scoreItem({ id: 'q2', question: 'y' }, [unit('q2', ['g2']), unit('q2', [], 1)], [{ id: 'g2' }], [{ id: 'g2' }]),
    scoreItem({ id: 'q3', question: 'w' }, [unit('q3', ['g3'])], [], [], 'qdrant timeout'),
  ]
  const r = harnessResult('coll_v1', outcomes, [{ id: 'q4', reason: 'no resolved evidence unit (behaviour abstain)' }], { depth: 8, resamples: 500 })
  assert.equal(r.n, 4)
  assert.equal(r.n + r.excluded.length, 5)
  // Context recall per item: 1, 0, 0.5 (one text-absent unit), 0 (failed retrieval) -> 37.5%.
  assert.equal(r.metrics['M-CTX-01']!.value, 37.5)
  assert.ok(r.metrics['M-CTX-01']!.low! <= 37.5 && r.metrics['M-CTX-01']!.high! >= 37.5)
  assert.deepEqual(Object.keys(r.metrics).filter((k) => k.startsWith('M-RET-01')), ['M-RET-01@1', 'M-RET-01@5'])
  // R@1: q1 hit at rank 1, q2 half its units -> (1 + 0 + 0.5 + 0) / 4.
  assert.equal(r.metrics['M-RET-01@1']!.value, 37.5)
  assert.equal(r.metrics['M-RET-07']!.value, 25)
  for (const [id, m] of Object.entries(r.metrics)) assert.ok(m.value >= 0 && m.value <= 100 && m.low! <= m.value && m.value <= m.high!, id)
  assert.equal(r.meta.errors, 1)
  assert.equal(r.meta.clusters, 3)
  assert.deepEqual(r.items.map((i) => i.reached), [true, false, false, false])
  assert.throws(() => harnessResult('c', [], [], { depth: 8 }), /0 evaluable/)
})

test('gate rows carry metrics and slices, never the question text', () => {
  const item = { id: 'q1', question: 'SECRET QUESTION', language: 'hi', case: { state: 'UP' } }
  const row = gateRow(item, scoreItem(item, [unit('q1', ['g1'])], [{ id: 'g1' }], [{ id: 'g1' }]))
  assert.doesNotMatch(JSON.stringify(row), /SECRET/)
  assert.deepEqual([row.context_recall, row.reached, row.state, row.language, row.base_id], [1, true, 'UP', 'hi', 'q1'])
})

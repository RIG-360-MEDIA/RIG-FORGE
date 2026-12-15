// Plan ST0.11.01 / ST7.01.01: nightly split guard (T7-S3), series rows (T7-B2,
// FAILED never partial), 7-night median drift (T7-B3), alert files.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { writeAlertFile } from '../../../scripts/ops/lib/alert-file'
import { medianDrift, median } from '../../../scripts/ops/nightly/drift'
import { parseSeries, rowsForResult, SERIES_HEADER, toCsvLines, type SeriesRow } from '../../../scripts/ops/nightly/series'
import { assertBuilderSplit, HoldoutRefused, loadSplit, NIGHTLY_SPLITS } from '../../../scripts/ops/nightly/splits'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-'))

function manifest(dir: string, m: Record<string, unknown>, body: string) {
  fs.writeFileSync(path.join(dir, 'items.jsonl'), body)
  const sha = createHash('sha256').update(body).digest('hex')
  const p = path.join(dir, 'm.json')
  fs.writeFileSync(p, JSON.stringify({ file: 'items.jsonl', sha256: sha, ...m }))
  return p
}

test('nightly split list holds no holdout tranche, NAS-HOLD or MON-PROD', () => {
  assert.deepEqual([...NIGHTLY_SPLITS], ['BY-DEV', 'BY-VAL', 'NAS-DEV'])
  for (const s of NIGHTLY_SPLITS) assert.doesNotThrow(() => assertBuilderSplit({ split: s, class: s === 'BY-VAL' ? 'val' : 'dev', file: 'x.jsonl' }))
})

test('holdout manifests are a hard error, never a skip (T7-S3)', () => {
  assert.throws(() => assertBuilderSplit({ split: 'BY-DEV', class: 'holdout', file: 'x.jsonl' }), HoldoutRefused)
  for (const s of ['BY-HOLD-N1', 'NAS-HOLD', 'MON-PROD', 'RES-1', 'FRESH']) {
    assert.throws(() => assertBuilderSplit({ split: s, class: 'dev', file: 'x.jsonl' }), HoldoutRefused, s)
  }
  assert.throws(() => assertBuilderSplit({ split: 'BY-VAL', class: 'val', file: 'tranche.jsonl.age' }), HoldoutRefused)
  assert.throws(() => assertBuilderSplit({ split: 'X', class: 'weird', file: 'x.jsonl' }), HoldoutRefused)
  assert.throws(() => assertBuilderSplit({ split: 'NAS-VAL', class: 'val', file: 'x.jsonl' }), HoldoutRefused)
  assert.doesNotThrow(() => assertBuilderSplit({ split: 'NAS-VAL', class: 'val', file: 'x.jsonl' }, { allowNasVal: true }))
})

test('an encrypted items file fails: the runner has no key to decrypt it', () => {
  const d = tmp()
  const p = manifest(d, { split: 'BY-DEV', class: 'dev', items: 1 }, 'age-encryption.org/v1\n-> X25519 abc\n')
  assert.throws(() => loadSplit(p), HoldoutRefused)
})

test('manifest checksum and size are enforced', () => {
  const d = tmp()
  const p = manifest(d, { split: 'BY-DEV', class: 'dev', items: 2 }, '{"id":"a"}\n{"id":"b"}\n')
  assert.equal(loadSplit(p).lines.length, 2)
  const bad = manifest(d, { split: 'BY-DEV', class: 'dev', items: 3 }, '{"id":"a"}\n{"id":"b"}\n')
  assert.throws(() => loadSplit(bad), /2 items, manifest says 3/)
  const m = JSON.parse(fs.readFileSync(p, 'utf8'))
  fs.writeFileSync(p, JSON.stringify({ ...m, sha256: 'f'.repeat(64) }))
  assert.throws(() => loadSplit(p), /sha256/)
})

const ctx = { date: '2026-12-16', split: 'BY-DEV', codeSha: 'abc', codeTreeHash: 'tree', configHash: 'cfg' }

test('a result with every item accounted for gives one row per metric', () => {
  const rows = rowsForResult(ctx, 10, { collection: 'c1', n: 9, excluded: [{ id: 'x', reason: 'no gold unit' }], metrics: { 'M-CTX-01': { value: 70, low: 60, high: 78 }, 'M-RET-01': { value: 80 } } })
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r) => r.status === 'OK' && r.n === 9 && r.excluded === 1 && r.collection === 'c1'))
})

test('missing items, 0 evaluable items, no result or a non-percentage -> one FAILED row, no partial metrics (T7-B2)', () => {
  const cases = [
    rowsForResult(ctx, 10, { collection: 'c', n: 8, metrics: { m: { value: 70 } } }),
    rowsForResult(ctx, 10, { collection: 'c', n: 0, excluded: [], metrics: { m: { value: 100 } } }),
    rowsForResult(ctx, 10, null),
    rowsForResult(ctx, 10, { collection: 'c', n: 10, metrics: { m: { value: 0.7 * 1000 } } }),
    rowsForResult(ctx, 10, { collection: 'c', n: 10, metrics: {} }),
  ]
  for (const rows of cases) {
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.status, 'FAILED')
    assert.equal(rows[0]!.value, null)
  }
})

test('series csv round-trips, including commas and quotes in reasons', () => {
  const rows = rowsForResult(ctx, 10, { collection: 'c', n: 10, metrics: { 'M-CTX-01': { value: 71.5, low: 65, high: 77 } } })
  const failed = rowsForResult({ ...ctx, split: 'BY-VAL' }, 5, null).map((r) => ({ ...r, reason: 'a, "b"' }))
  const text = [SERIES_HEADER.join(','), ...toCsvLines([...rows, ...failed])].join('\n')
  const back = parseSeries(text)
  assert.equal(back.length, 2)
  assert.equal(back[0]!.value, 71.5)
  assert.equal(back[1]!.reason, 'a, "b"')
  assert.equal(back[1]!.status, 'FAILED')
})

function night(date: string, value: number | null, status: SeriesRow['status'] = 'OK'): SeriesRow {
  return { ...ctx, date, status, collection: 'c', metric: 'M-CTX-01', value, low: null, high: null, n: 100, excluded: 0, reason: '' }
}

test('drift: exactly 2.0 points below the 7-night median is not a drop; 2.1 is (T7-B3)', () => {
  const hist = ['01', '02', '03', '04', '05', '06', '07'].map((d) => night(`2026-12-${d}`, 70))
  assert.equal(medianDrift(hist, night('2026-12-08', 68)).drop, false)
  assert.equal(medianDrift(hist, night('2026-12-08', 67.9)).drop, true)
  assert.equal(medianDrift(hist, night('2026-12-08', 75)).drop, false)
})

test('drift uses only the previous 7 OK nights; failed nights are not history', () => {
  const hist = [
    night('2026-11-20', 10), // older than the window
    ...['01', '02', '03', '04', '05', '06'].map((d) => night(`2026-12-${d}`, 70)),
    night('2026-12-07', null, 'FAILED'),
    night('2026-12-07', 71),
  ]
  const r = medianDrift(hist, night('2026-12-08', 69))
  assert.equal(r.nights, 7)
  assert.equal(r.median, 70)
  assert.equal(median([]), null)
  assert.equal(medianDrift([], night('2026-12-08', 10)).drop, false, 'no history: nothing to compare, no alert')
})

test('alert files are written atomically with the alert id as the name', () => {
  const d = tmp()
  const f = writeAlertFile({ id: 'AL-11', ok: false, severity: 'warn', msg: 'x'.repeat(900), maxAgeH: 50 }, d)
  const body = JSON.parse(fs.readFileSync(f, 'utf8'))
  assert.equal(body.id, 'AL-11')
  assert.equal(body.ok, false)
  assert.equal(body.msg.length, 600)
  assert.deepEqual(fs.readdirSync(d), ['AL-11.json'])
  assert.throws(() => writeAlertFile({ id: '../x', ok: true, severity: 'warn', msg: '', maxAgeH: 1 }, d))
})

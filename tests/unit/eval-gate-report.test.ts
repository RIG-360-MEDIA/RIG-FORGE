// Gate report generator (plan file 05 section 2.1, CV-06): per-criterion
// PASS / BLOCK with CI, counts, b / c and Holm; no item text or ids; slice
// cells only with n >= 30.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildGateReport, renderGateReport, type GateSpec, type Row } from '../../lib/eval/gate-report'
import { seededRandom } from '../../lib/eval/bootstrap'

const SECRET = 'What is the FAR for plots above 500 sq m in Lucknow'
const states = ['UP', 'Bihar', 'Delhi', 'Goa']

/** 300 paired rows. The candidate fixes `fix` items and breaks `brk` items (wrong flag). */
function arms(fix: number, brk: number) {
  const rand = seededRandom(17)
  const base: Row[] = []
  const cand: Row[] = []
  for (let i = 0; i < 300; i++) {
    const id = `ITEM-SECRET-${i}`
    // state: UP 150, Bihar 120, Delhi 20, Goa 10 (Delhi and Goa are below 30).
    const state = i < 150 ? states[0] : i < 270 ? states[1] : i < 290 ? states[2] : states[3]
    const wrongB = i < 60
    const wrongC = (wrongB && i >= fix) || (!wrongB && i >= 60 && i < 60 + brk)
    const reach = 0.6 + 0.3 * rand()
    const common = { id, question: SECRET, state, language: i % 3 ? 'en' : 'hi', latency: 1 + rand() * 2 }
    base.push({ ...common, wrong: wrongB, correct: !wrongB, reach, conf: rand(), cited_ok: 3, cited_all: 4 })
    cand.push({ ...common, wrong: wrongC, correct: !wrongC, reach: Math.min(1, reach + 0.05), conf: rand(), cited_ok: 4, cited_all: 4 })
  }
  return { base, cand }
}

const spec = (criteria: GateSpec['criteria'], extra: Partial<GateSpec> = {}): GateSpec =>
  ({ gate: 'G-TEST', resamples: 1000, seed: 1, manifest: { code_sha: 'abc123', config_hash: 'cfg', eval_lock_sha: 'lock1' }, criteria, ...extra })

test('non-inferiority on the wrong rate: PASS when the candidate fixes more than it breaks, BLOCK otherwise', () => {
  const good = arms(20, 5)
  const r = buildGateReport(spec([{ id: 'TH-28b', metric: 'M-GEN-02', kind: 'paired-binary', field: 'wrong', better: 'lower', test: 'non-inferiority', margin: 0.05, severity: 'HARD' }]), good.cand, good.base)
  const c = r.criteria[0]!
  assert.equal(c.result, 'PASS')
  assert.deepEqual([c.b, c.c, c.n], [5, 20, 300])
  assert.ok(c.high! < 0.05)
  const bad = arms(0, 30)
  const r2 = buildGateReport(spec([{ id: 'TH-28b', metric: 'M-GEN-02', kind: 'paired-binary', field: 'wrong', better: 'lower', test: 'non-inferiority', margin: 0.05, severity: 'HARD' }]), bad.cand, bad.base)
  assert.equal(r2.criteria[0]!.result, 'BLOCK')
  assert.equal(r2.verdict, 'BLOCK')
})

test('superiority: exact McNemar p and the direction both required', () => {
  const { cand, base } = arms(30, 2)
  const r = buildGateReport(spec([{ id: 'TH-06g', metric: 'M-GEN-01a', kind: 'paired-binary', field: 'correct', better: 'higher', test: 'superiority' }]), cand, base)
  const c = r.criteria[0]!
  assert.deepEqual([c.b, c.c], [2, 30])
  assert.ok(c.p! < 1e-5)
  assert.equal(c.result, 'PASS')
  // Same counts the other way round: significant but worse -> BLOCK.
  const r2 = buildGateReport(spec([{ id: 'TH-06g', metric: 'M-GEN-01a', kind: 'paired-binary', field: 'correct', better: 'higher', test: 'superiority' }]), base, cand)
  assert.equal(r2.criteria[0]!.result, 'BLOCK')
})

test('Holm family: TH-28(a) style no-increase checks share the 0.05/4 .. 0.05 levels', () => {
  const { cand, base } = arms(0, 9)
  // b = 9, c = 0: one-sided p = 0.5^9 = 0.00195. Alone it BLOCKs; in a family of 4 with three clean checks it still BLOCKs (0.0078 < 0.05).
  for (const r of [...cand, ...base]) { r.del = false; r.unv = false; r.reask = false }
  const fam = (field: string) => ({ id: `TH-28a-${field}`, metric: 'M-GEN-07', kind: 'paired-binary' as const, field, better: 'lower' as const, test: 'no-increase' as const, holm: 'TH-28a', severity: 'HARD' as const })
  const r = buildGateReport(spec([fam('wrong'), fam('del'), fam('unv'), fam('reask')]), cand, base)
  const w = r.criteria[0]!
  assert.equal(w.result, 'BLOCK')
  assert.ok(Math.abs(w.p! - 0.5 ** 9) < 1e-12)
  assert.ok(Math.abs(w.pAdjusted! - 4 * 0.5 ** 9) < 1e-12)
  assert.deepEqual(r.criteria.slice(1).map((c) => c.result), ['PASS', 'PASS', 'PASS'])
  // b = 4, c = 0: p = 0.0625 alone -> no BLOCK.
  const small = arms(0, 4)
  assert.equal(buildGateReport(spec([fam('wrong')]), small.cand, small.base).criteria[0]!.result, 'PASS')
})

test('per-state paired check: only cells with n >= 30 are shown; a failing hidden cell still BLOCKs and is counted', () => {
  const { cand, base } = arms(0, 0)
  // Break 9 Goa items (n = 10): significant within Goa only.
  cand.filter((r) => r.state === 'Goa').slice(0, 9).forEach((r) => { r.wrong = true })
  const r = buildGateReport(spec([{ id: 'TH-28g', metric: 'M-GEN-02', kind: 'paired-binary', field: 'wrong', better: 'lower', test: 'no-increase', bySlice: 'state' }]), cand, base)
  assert.equal(r.criteria[0]!.result, 'BLOCK')
  assert.match(r.criteria[0]!.note!, /withheld/)
  assert.deepEqual(r.slices.map((s) => s.level).sort(), ['Bihar', 'UP'])
  assert.equal(r.withheldSliceCells, 2)
})

test('unpaired criteria: Wilson proportion, BCa mean, pooled ratio, p95 order statistic, ECE, zero-count', () => {
  const { cand } = arms(20, 5)
  for (const r of cand) r.deleted = false
  const r = buildGateReport(spec([
    { id: 'TH-09', metric: 'M-GEN-01a', kind: 'proportion', field: 'correct', min: 0.6 },
    { id: 'TH-06', metric: 'M-CTX-01', kind: 'mean', field: 'reach', lowerMin: 0.7 },
    { id: 'TH-23', metric: 'M-GEN-06', kind: 'pooled', num: 'cited_ok', den: 'cited_all', min: 0.9 },
    { id: 'TH-11', metric: 'M-OPS-01', kind: 'quantile', field: 'latency', q: 0.95, upperMax: 3 },
    { id: 'TH-26', metric: 'M-ECE', kind: 'ece', confidence: 'conf', correct: 'correct' },
    { id: 'TH-16del', metric: 'M-GEN-07', kind: 'zero', field: 'deleted', severity: 'HARD' },
  ], { slices: ['state', 'language'] }), cand)
  const by = Object.fromEntries(r.criteria.map((c) => [c.id, c]))
  assert.deepEqual([by['TH-09']!.num, by['TH-09']!.den], [255, 300])
  assert.equal(by['TH-09']!.result, 'PASS')
  assert.equal(by['TH-06']!.result, 'PASS')
  assert.ok(by['TH-06']!.low! < by['TH-06']!.value! && by['TH-06']!.value! < by['TH-06']!.high!)
  assert.equal(by['TH-23']!.value, 1)
  assert.equal(by['TH-11']!.result, 'PASS')
  assert.match(by['TH-11']!.note!, /ranks 277\.\.293/)
  assert.equal(by['TH-26']!.result, 'REPORT')
  assert.equal(by['TH-16del']!.result, 'PASS')
  assert.match(by['TH-16del']!.threshold, /1\.26%/)
  // Slices: UP 150, Bihar 120, en 200, hi 100 shown for TH-09 and TH-06; Delhi 20 and Goa 10 withheld.
  assert.ok(r.slices.every((s) => s.n >= 30))
  assert.deepEqual(r.slices.filter((s) => s.criterion === 'TH-09').map((s) => `${s.field}:${s.level}`).sort(), ['language:en', 'language:hi', 'state:Bihar', 'state:UP'])
  assert.equal(r.withheldSliceCells, 4)
})

test('the rendered report carries the manifest and verdict but no item ids or text', () => {
  const { cand, base } = arms(20, 5)
  const r = buildGateReport(spec([
    { id: 'TH-08', metric: 'M-GEN-02', kind: 'paired-binary', field: 'wrong', better: 'lower', test: 'non-inferiority', margin: 0.04 },
    { id: 'TH-28c', metric: 'M-CTX-01', kind: 'paired-mean', field: 'reach', better: 'higher', test: 'max-drop', maxDrop: 0.02 },
    { id: 'TH-06g', metric: 'M-CTX-01', kind: 'paired-mean', field: 'reach', better: 'higher', test: 'superiority' },
  ], { slices: ['state'] }), cand, base, { candidate_rows_sha256: 'f00d' })
  const md = renderGateReport(r)
  assert.doesNotMatch(md, /ITEM-SECRET|Lucknow|FAR for plots/)
  assert.doesNotMatch(JSON.stringify(r), /ITEM-SECRET|Lucknow/)
  assert.match(md, /\| code_sha \| abc123 \|/)
  assert.match(md, /candidate_rows_sha256 \| f00d/)
  assert.match(md, /## Verdict: PASS/)
  assert.equal(r.criteria[1]!.result, 'PASS')
  assert.ok(Math.abs(r.criteria[1]!.value! - 0.05) < 1e-9, 'reach gain of 5 points')
  assert.equal(r.criteria[2]!.result, 'PASS')
})

test('refusals: item-level slice fields, paired criteria without a baseline, missing partners, empty sets', () => {
  const { cand, base } = arms(1, 1)
  assert.throws(() => buildGateReport(spec([{ id: 'x', metric: 'm', kind: 'proportion', field: 'correct' }], { slices: ['id'] }), cand), /item-level/)
  assert.throws(() => buildGateReport(spec([{ id: 'x', metric: 'm', kind: 'paired-binary', field: 'wrong', better: 'lower', test: 'no-increase' }]), cand), /baseline/)
  assert.throws(() => buildGateReport(spec([]), cand), /no criteria/)
  const r = buildGateReport(spec([{ id: 'x', metric: 'm', kind: 'paired-binary', field: 'wrong', better: 'lower', test: 'no-increase' }]), cand, base.slice(1))
  assert.equal(r.criteria[0]!.result, 'BLOCK')
  assert.match(r.criteria[0]!.note!, /1 rows without a partner/)
  const e = buildGateReport(spec([{ id: 'y', metric: 'm', kind: 'proportion', field: 'correct', where: { state: 'Nowhere' }, min: 0 }]), cand)
  assert.equal(e.criteria[0]!.result, 'BLOCK', 'an empty denominator is never a pass')
})

test('the checked-in H-RET reach guard spec runs on H-RET gate rows', async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { gateRow, scoreItem } = await import('../../lib/eval/h-ret')
  const s = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'eval', 'gates', 'h-ret-reach.json'), 'utf8')) as GateSpec
  const rows = (shift: number) => Array.from({ length: 80 }, (_, i) => {
    const item = { id: `q${i}`, question: 'x', language: i % 2 ? 'en' : 'hi', case: { state: 'UP' } }
    const unit = { item_id: item.id, unit: 0, class: 'intact' as const, point_ids: ['g'], file: 'a.pdf', page: 1 }
    const hit = (i + shift) % 4 !== 0
    return gateRow(item, scoreItem(item, [unit], hit ? [{ id: 'g' }] : [{ id: 'z' }], hit ? [{ id: 'g' }] : [{ id: 'z' }]))
  })
  const r = buildGateReport({ ...s, resamples: 500 }, rows(0), rows(0))
  assert.equal(r.verdict, 'PASS')
  assert.equal(r.criteria.find((c) => c.id === 'TH-28c')!.value, 0)
  // INFO criteria never decide the verdict.
  assert.ok(r.criteria.filter((c) => c.severity === 'INFO').every((c) => c.result === 'REPORT'))
})

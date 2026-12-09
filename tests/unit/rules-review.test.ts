// Plan S1.5.2: rule row input checks, bands as [lo,hi), database refusals.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { PARAMETERS, UNITS_SI, databaseRefusal, describeBand, parseBand, validateRule } from '../../lib/rules/review'

const base = {
  parameter: 'far', useType: 'Residential', plotAreaRange: { lo: 150, hi: 250 }, roadWidthRange: null,
  value: '1.75', unitSi: 'ratio', page: '12', originalText: '150-250 sq m | 1.75',
}

test('bands: form values become [lo,hi); literals checked', () => {
  assert.deepEqual(parseBand({ lo: 150, hi: 250 }, 'p'), { ok: true, value: '[150,250)' })
  assert.deepEqual(parseBand({ lo: 250, hi: '' }, 'p'), { ok: true, value: '[250,)' })
  assert.deepEqual(parseBand({ lo: null, hi: 9 }, 'p'), { ok: true, value: '(,9)' })
  assert.deepEqual(parseBand({ lo: '', hi: '' }, 'p'), { ok: true, value: null })
  assert.deepEqual(parseBand(' [150, 250) ', 'p'), { ok: true, value: '[150,250)' })
  assert.deepEqual(parseBand('(9,18]', 'p'), { ok: true, value: '(9,18]' })
  assert.deepEqual(parseBand('[,]', 'p'), { ok: true, value: null })
  assert.equal(parseBand({ lo: 250, hi: 150 }, 'p').ok, false)
  assert.equal(parseBand({ lo: -1, hi: 5 }, 'p').ok, false)
  assert.equal(parseBand('150-250', 'p').ok, false)
  assert.equal(parseBand("[1,2); DROP TABLE x", 'p').ok, false)
})

test('describe bands for people', () => {
  assert.equal(describeBand('[150,250)', 'sq m'), '150 to under 250 sq m')
  assert.equal(describeBand('[250,)', 'sq m'), '250 sq m and above')
  assert.equal(describeBand('(,9)', 'm'), 'under 9 m')
  assert.equal(describeBand(null, 'm'), 'any')
})

test('a full row validates and normalises', () => {
  const r = validateRule(base)
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.value.useType, 'residential')
    assert.equal(r.value.value, 1.75)
    assert.equal(r.value.page, 12)
    assert.equal(r.value.plotAreaRange, '[150,250)')
    assert.equal(r.value.terrain, null)
  }
})

test('rows that must not reach the database', () => {
  assert.equal(validateRule({ ...base, parameter: 'fsi' }).ok, false)
  assert.equal(validateRule({ ...base, useType: ' ' }).ok, false)
  assert.equal(validateRule({ ...base, value: '', valueText: '' }).ok, false, 'value or text required')
  assert.equal(validateRule({ ...base, value: '', valueText: 'as per NBC' }).ok, true)
  assert.equal(validateRule({ ...base, value: 55 }).ok, false, 'FAR 55')
  assert.equal(validateRule({ ...base, parameter: 'ground_coverage', unitSi: 'percent', value: 500 }).ok, false)
  assert.equal(validateRule({ ...base, unitSi: 'sqft' }).ok, false)
  assert.equal(validateRule({ ...base, page: 0 }).ok, false)
  assert.equal(validateRule({ ...base, originalText: '' }).ok, false, 'no row without the printed text')
  assert.equal(validateRule({ ...base, terrain: 'coastal' }).ok, false)
  assert.equal(validateRule({ ...base, effectiveFrom: '2020-01-01', effectiveTo: '2019-01-01' }).ok, false)
  assert.equal(validateRule({ ...base, otherConditions: [1] }).ok, false)
})

test('enums match the SQL constraints', () => {
  // 2026-12-10-rules-extracted.sql re-creates the parameter check with far_max
  const sql = ['2026-12-08-rag-rules.sql', '2026-12-10-rules-extracted.sql'].map((f) => readFileSync(`prisma/manual/${f}`, 'utf8')).join('\n')
  for (const p of PARAMETERS) assert.ok(sql.includes(`'${p}'`), p)
  for (const u of UNITS_SI) assert.ok(sql.includes(`'${u}'`), u)
})

test('trigger and check errors are shown in plain words', () => {
  const overlap = new Error('Invalid `prisma.$executeRawUnsafe()` invocation:\n\nRaw query failed. Code: `P0001`. Message: `ERROR: Overlaps an approved rule for the same document, parameter, use, terrain, plot band, road band and period`')
  assert.equal(databaseRefusal(overlap), 'Overlaps an approved rule for the same document, parameter, use, terrain, plot band, road band and period')
  assert.equal(databaseRefusal(new Error('ERROR: An approved rule cannot be edited; add a new row that supersedes it\nCONTEXT: ...')), 'An approved rule cannot be edited; add a new row that supersedes it')
  assert.match(databaseRefusal(new Error('new row violates check constraint "Rule_sane_values"')) ?? '', /Rule_sane_values/)
  assert.equal(databaseRefusal(new Error('connection reset')), null)
})

test('band continuity: gaps and overlaps among live rows are flagged', async () => {
  const { bandWarnings } = await import('../../lib/rules/review')
  const row = (id: string, plot: string | null, status = 'proposed') => ({ id, parameter: 'far', useType: 'residential', terrain: null, roadWidthRange: null, plotAreaRange: plot, reviewStatus: status })
  assert.deepEqual(bandWarnings([row('a', '[0,150)'), row('b', '[150,250)'), row('c', '[250,)')]), [])
  assert.match(bandWarnings([row('a', '[0,150)'), row('b', '[200,250)')])[0] ?? '', /gap from 150 to 200/)
  assert.match(bandWarnings([row('a', '[0,200)', 'approved'), row('b', '[150,250)')])[0] ?? '', /overlap/)
  assert.deepEqual(bandWarnings([row('a', '[0,200)', 'superseded'), row('b', '[150,250)')]), [], 'superseded rows ignored')
})

// Plan S1.4.3: registry review edits, accept rules and filters.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DOC_STATUSES, DOC_TYPES, acceptBlocker, missingDate, parseFilters, validatePatch, type DocValues } from '../../lib/registry/review'
import { readFileSync } from 'node:fs'

const doc = (over: Partial<DocValues> = {}): DocValues => ({
  id: 'd1', title: null, jurisdictionState: 'Uttarakhand', docType: 'bylaw', status: 'notified', reviewNote: null,
  gazetteDate: null, effectiveFrom: new Date('2011-01-01T00:00:00Z'), effectiveTo: null, year: 2011, languages: ['en'],
  supersedesId: null, inheritsFromId: null, ...over,
})

test('edits: only changed fields are recorded, with before and after', () => {
  const r = validatePatch({ status: 'notified', year: '2016', effectiveFrom: '2011-01-01', jurisdictionCity: 'Dehradun' }, doc())
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.change, { year: [2011, 2016], jurisdictionCity: [null, 'Dehradun'] })
  assert.deepEqual(r.data, { year: 2016, jurisdictionCity: 'Dehradun' })
})

test('edits: bad values and unknown fields refused', () => {
  assert.equal(validatePatch({ docType: 'novel' }, doc()).ok, false)
  assert.equal(validatePatch({ status: 'maybe' }, doc()).ok, false)
  assert.equal(validatePatch({ effectiveFrom: '2026-02-30' }, doc()).ok, false, 'not a real date')
  assert.equal(validatePatch({ year: 1200 }, doc()).ok, false)
  assert.equal(validatePatch({ reviewStatus: 'approved' }, doc()).ok, false, 'review status only via accept/reject')
  assert.equal(validatePatch({ version: 9 }, doc()).ok, false)
  assert.equal(validatePatch({ supersedesId: 'd1' }, doc()).ok, false, 'no self link')
  assert.equal(validatePatch({ supersedesId: "x'; drop" }, doc()).ok, false)
  assert.equal(validatePatch({ effectiveTo: '2010-01-01' }, doc()).ok, false, 'from after to')
})

test('optional columns: editable only when the column exists', () => {
  assert.equal(validatePatch({ familyId: 'fam-1' }, doc(), []).ok, false)
  const r = validatePatch({ familyId: 'fam-1' }, doc(), ['familyId'])
  assert.ok(r.ok)
  if (r.ok) {
    assert.deepEqual(r.optional, { familyId: 'fam-1' })
    assert.deepEqual(r.data, {})
  }
  assert.equal(validatePatch({ dateSource: 'gazette' }, doc(), ['dateSource']).ok, false, 'dateSource is read-only here')
})

test('languages normalised; empty strings clear text fields', () => {
  const r = validatePatch({ languages: 'HI, en ,hi', authority: '  ' }, doc({ authority: 'MDDA' }))
  assert.ok(r.ok)
  if (r.ok) assert.deepEqual(r.change, { languages: [['en'], ['hi', 'en']], authority: ['MDDA', null] })
})

test('accept: unknown status needs a reason (matches the SQL check)', () => {
  assert.match(acceptBlocker(doc({ status: 'unknown' })) ?? '', /review note/)
  assert.equal(acceptBlocker(doc({ status: 'unknown', reviewNote: 'no gazette copy found' })), null)
  assert.equal(acceptBlocker(doc()), null)
})

test('enums match the SQL constraints', () => {
  const sql = readFileSync('prisma/manual/2026-12-08-rag-registry.sql', 'utf8')
  for (const t of DOC_TYPES) assert.ok(sql.includes(`'${t}'`), t)
  for (const s of DOC_STATUSES) assert.ok(sql.includes(`'${s}'`), s)
})

test('filters: unknown values dropped; missing date', () => {
  const f = parseFilters(new URLSearchParams('state=Uttarakhand&docType=novel&status=draft&reviewStatus=proposed&missingDate=1&q=mdda'))
  assert.deepEqual(f, { state: 'Uttarakhand', docType: undefined, status: 'draft', reviewStatus: 'proposed', missingDate: true, watched: false, q: 'mdda' })
  assert.equal(missingDate({ gazetteDate: null, effectiveFrom: null }), true)
  assert.equal(missingDate({ gazetteDate: new Date(), effectiveFrom: null }), false)
})

test('versions SQL present: a person-set date becomes a manual date; amended allowed', () => {
  const cols = ['familyId', 'dateSource', 'amendsId'] as const
  const r = validatePatch({ effectiveFrom: '2016-04-01' }, doc({ dateSource: 'file_name_estimated' }), cols)
  assert.ok(r.ok)
  if (r.ok) {
    assert.deepEqual(r.optional, { dateSource: 'manual' })
    assert.deepEqual(r.change.dateSource, ['file_name_estimated', 'manual'])
  }
  const named = validatePatch({ effectiveFrom: '2016-04-01', dateSource: 'title_page' }, doc(), cols)
  assert.ok(named.ok && named.optional.dateSource === 'title_page', 'an explicit source is kept')
  assert.equal(validatePatch({ dateSource: 'guess' }, doc(), cols).ok, false)
  assert.equal(validatePatch({ status: 'amended' }, doc(), cols).ok, true)
  assert.equal(validatePatch({ status: 'amended' }, doc(), []).ok, false, 'not without the versions SQL')
  assert.equal(validatePatch({ amendsId: 'd1' }, doc(), cols).ok, false, 'no self link')
})

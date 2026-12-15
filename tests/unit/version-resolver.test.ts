// Version resolver at query time (plan P2 ST2.08.01, AR2-12; RC-D2): which
// edition of a work is in force on a date, from the registry's validity
// ranges (not from payload stamps a re-index wipes), the amendments in force
// with it, and a warning when the library cannot answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyResolver, authorityRank, parseAsOf, resolve, type Edition } from '../../lib/registry/version-resolver'
import { type DocVersion, type VersionIndex } from '../../lib/rag/versions'

const ed = (docId: string, validFrom: string | null, validTo: string | null, over: Partial<Edition> = {}): Edition => ({
  docId, workId: 'w-uk', validFrom, validTo, status: 'notified', instrumentKind: 'principal', docType: 'bylaw', supersedesId: null, amendsIds: [], ...over,
})
const UK = [
  ed('uk2008', '2008-04-01', '2016-07-01', { status: 'superseded' }),
  ed('uk2016', '2016-07-01', null, { supersedesId: 'uk2008' }),
  ed('go2022', '2022-01-07', null, { instrumentKind: 'amendment', amendsIds: ['uk2016'] }),
]

test('latest in force today; amendments in force with it', () => {
  const r = resolve(UK, '2026-12-15')
  assert.equal(r.inForce, 'uk2016')
  assert.deepEqual(r.superseded, ['uk2008'])
  assert.deepEqual(r.amendments, ['go2022'])
  assert.deepEqual(r.warnings, [])
})

test('as-of date exactly on effective_from: the new edition; the day before: the old one', () => {
  assert.equal(resolve(UK, '2016-07-01').inForce, 'uk2016')
  assert.equal(resolve(UK, '2016-06-30').inForce, 'uk2008')
  assert.deepEqual(resolve(UK, '2016-06-30').future, ['uk2016', 'go2022'])
})

test('amendment effective later than its base: not in force before its own date', () => {
  assert.deepEqual(resolve(UK, '2021-12-31').amendments, [])
  assert.deepEqual(resolve(UK, '2022-01-07').amendments, ['go2022'])
})

test('as-of before the first edition: no edition in force, flagged', () => {
  const r = resolve(UK, '2001-01-01')
  assert.equal(r.inForce, null)
  assert.match(r.warnings.join(' '), /before the first edition/)
})

test('NBC 2016 withdrawn 30 Apr 2026 (gap B7): in force before, nothing in force after, no successor flagged', () => {
  const nbc = [ed('nbc2016', '2016-12-30', '2026-04-30', { workId: 'w-nbc', docType: 'national_code', status: 'withdrawn' })]
  assert.equal(resolve(nbc, '2025-06-01').inForce, 'nbc2016')
  const after = resolve(nbc, '2026-12-15')
  assert.equal(after.inForce, null)
  assert.deepEqual(after.superseded, ['nbc2016'])
  assert.match(after.warnings.join(' '), /no edition in force/)
  assert.match(after.warnings.join(' '), /without a successor/)
})

test('two works with the same family name are resolved separately', () => {
  const a = resolve([ed('a1', '2010-01-01', null, { workId: 'w-parking' })], '2020-01-01')
  const b = resolve([ed('b1', '2015-01-01', null, { workId: 'w-bylaws' })], '2020-01-01')
  assert.equal(a.inForce, 'a1')
  assert.equal(b.inForce, 'b1')
})

test('a draft or a model text is never the edition in force', () => {
  const r = resolve([ed('d', '2025-01-01', null, { status: 'draft' }), ed('m', '2024-01-01', null, { instrumentKind: 'model' }), ed('p', '2019-01-01', null)], '2026-01-01')
  assert.equal(r.inForce, 'p')
})

test('question dates: explicit date, year, none', () => {
  const today = '2026-12-15'
  assert.equal(parseAsOf('What was the FAR as on 12 March 2021 in Dehradun?', today), '2021-03-12')
  assert.equal(parseAsOf('setback in force on 01.04.2019', today), '2019-04-01')
  assert.equal(parseAsOf('Which bye-laws were in force in 2015?', today), '2015-12-31')
  assert.equal(parseAsOf('2015 में लागू उपविधि', today), '2015-12-31')
  assert.equal(parseAsOf('What is the FAR for a 2000 sqm plot?', today), today)
  assert.equal(parseAsOf('What is the current setback?', today), today)
})

test('authority order: in force over superseded, notified over draft, state law over a BIS model', () => {
  const r = (o: Partial<Edition>) => authorityRank({ ...ed('x', '2020-01-01', null), ...o })
  assert.ok(r({ status: 'notified' }) > r({ status: 'superseded' }))
  assert.ok(r({ status: 'notified' }) > r({ status: 'draft' }))
  assert.ok(r({ instrumentKind: 'principal' }) > r({ instrumentKind: 'model', docType: 'model_regulation' }))
})

const v = (path: string, docId: string, over: Partial<DocVersion> = {}): DocVersion => ({
  path, fileName: `${docId}.pdf`, docId, familyId: `fam-${docId}`, status: 'notified', effectiveFrom: null, year: null, dateSource: null, superseded: false,
  supersededByName: null, amendedByNames: [], latestInFamily: true, copyOf: null, jurisdictionState: 'Uttarakhand', jurisdictionCity: null, docType: 'bylaw', ...over,
})

test('index view: an as-of question makes the edition in force then the current one, the later one labelled', () => {
  // Payload stamps wiped by a re-index: both editions look current.
  const index: VersionIndex = new Map([['/a/2008.pdf', v('/a/2008.pdf', 'uk2008')], ['/a/2016.pdf', v('/a/2016.pdf', 'uk2016')], ['/a/other.pdf', v('/a/other.pdf', 'other')]])
  const view = applyResolver(index, UK, '2015-06-01')
  assert.notEqual(view, index)
  assert.equal(view.get('/a/2008.pdf')!.superseded, false)
  assert.equal(view.get('/a/2008.pdf')!.latestInFamily, true)
  assert.equal(view.get('/a/2016.pdf')!.superseded, true, 'later than the date asked: not in force then')
  assert.match(view.get('/a/2016.pdf')!.supersededByName ?? '', /uk2008\.pdf.*in force on 2015-06-01/)
  assert.equal(view.get('/a/2008.pdf')!.familyId, 'w-uk', 'editions of one work are one family')
  assert.deepEqual(view.get('/a/other.pdf'), index.get('/a/other.pdf'), 'a document of no resolved work is untouched')
  // Today: the 2016 edition is current and the 2008 one superseded by it.
  const now = applyResolver(index, UK, '2026-12-15')
  assert.equal(now.get('/a/2016.pdf')!.superseded, false)
  assert.equal(now.get('/a/2008.pdf')!.superseded, true)
  assert.equal(now.get('/a/2008.pdf')!.supersededByName, 'uk2016.pdf')
  // The input is not changed.
  assert.equal(index.get('/a/2016.pdf')!.superseded, false)
})

test('RAG_VERSION_RESOLVER off (default): the answer path gets the index it had, same object', async () => {
  const { registryQueryView, resolverEnabled } = await import('../../lib/registry/query-view')
  delete process.env.RAG_VERSION_RESOLVER
  delete process.env.REGISTRY_APPROVAL_V2
  assert.equal(resolverEnabled(), false)
  const index: VersionIndex = new Map([['/a/2016.pdf', v('/a/2016.pdf', 'uk2016')]])
  assert.equal(await registryQueryView(index, 'What was the FAR as on 12 March 2015?'), index)
})

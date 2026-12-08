// Client brief step 2 (B7): editions and amendments grouped into families,
// later edition supersedes earlier; proposals with evidence only.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { nameKey, proposeFamilies, type FamilyInput } from '../../lib/registry/families'

const doc = (id: string, fileName: string, over: Partial<FamilyInput> = {}): FamilyInput => ({
  id, path: `/utility data/By_Laws/MDDA UTTARAKHAND/${fileName}`, fileName,
  jurisdictionState: 'Uttarakhand', authority: 'MDDA', docType: 'bylaw', status: 'unknown', effectiveFrom: null, year: null, ...over,
})

test('name key: years, generic words, state and authority drop out; volumes stay', () => {
  assert.deepEqual(nameKey('MDDA Building Bye-laws 2011.pdf', 'MDDA'), [])
  assert.deepEqual(nameKey('MDDA Compiled_byelaws_uttarakhand.pdf', 'MDDA'), [])
  assert.deepEqual(nameKey('MDDA Parking Bye-laws 2019.pdf', 'MDDA'), ['parking'])
  assert.deepEqual(nameKey('NBC 2016 VOL1.pdf', null), ['national', 'vol1'])
  assert.deepEqual(nameKey('National Building Code 2005 Vol 1.pdf', null), ['national', 'vol1'])
})

test('the brief example: 2011 bylaws -> G.O. 2022 -> 2025 edition', () => {
  const docs = [
    doc('b2011', 'MDDA Building Bye-laws 2011.pdf', { effectiveFrom: '2011-04-12', year: 2011 }),
    doc('go2022', 'G-O-07-01-2022.pdf', { docType: 'government_order', effectiveFrom: '2022-01-07', year: 2022, head: 'भवन निर्माण एवं विकास उपविधि में संशोधन' }),
    doc('b2025', 'MDDA Compiled_byelaws_uttarakhand.pdf', { effectiveFrom: '2025-03-01', year: 2025 }),
    doc('park', 'MDDA Parking Bye-laws 2019.pdf', { effectiveFrom: '2019-05-01', year: 2019 }),
    doc('draft', 'DRAFT bye-laws 2026.pdf', { status: 'draft', year: 2026 }),
  ]
  const { families, links } = proposeFamilies(docs)
  const by = new Map(links.map((l) => [l.id, l]))
  const fam = families.find((f) => f.editions.includes('b2011'))!
  assert.deepEqual(fam.editions, ['b2025', 'b2011'])
  assert.deepEqual(fam.amendments, ['go2022'])
  assert.equal(fam.latestId, 'b2025')
  assert.equal(by.get('b2025')?.supersedesId, 'b2011')
  assert.equal(by.get('b2011')?.status, 'superseded')
  assert.equal(by.get('go2022')?.amendsId, 'b2011')
  assert.equal(by.get('go2022')?.status, 'superseded') // the 2025 edition came after it
  assert.equal(by.get('go2022')?.familyId, fam.familyId)
  assert.match(by.get('b2011')?.evidence ?? '', /superseded by MDDA Compiled_byelaws_uttarakhand\.pdf \(2025-03-01\)/)
  // Parking bylaws are another instrument; the draft is in no family.
  assert.notEqual(by.get('park')?.familyId ?? null, fam.familyId)
  assert.equal(by.get('draft'), undefined)
})

test('a G.O. after the latest edition amends it (status amended), nothing superseded', () => {
  const { links } = proposeFamilies([
    doc('b2016', 'MDDA Bye-laws 2016.pdf', { effectiveFrom: '2016-07-01', year: 2016 }),
    doc('go2023', 'GO amendment 2023.pdf', { docType: 'amendment', effectiveFrom: '2023-03-15', year: 2023, head: 'Amendment to the MDDA Building Bye-laws, 2016' }),
  ])
  const by = new Map(links.map((l) => [l.id, l]))
  assert.equal(by.get('go2023')?.amendsId, 'b2016')
  assert.equal(by.get('b2016')?.status, 'amended')
  assert.notEqual(by.get('go2023')?.status, 'superseded')
})

test('undated or same-dated editions get no supersede link, only evidence', () => {
  const { links } = proposeFamilies([
    doc('a', 'MDDA Bye-laws 2016.pdf', { effectiveFrom: '2016-07-01' }),
    doc('b', 'MDDA Bye-laws copy.pdf'),
    doc('c', 'MDDA Bye-laws final.pdf', { effectiveFrom: '2016-07-01' }),
  ])
  const by = new Map(links.map((l) => [l.id, l]))
  assert.ok(links.every((l) => l.supersedesId === null && l.status !== 'superseded'))
  assert.match(by.get('b')?.evidence ?? '', /no date/)
  assert.match(by.get('a')?.evidence ?? by.get('c')?.evidence ?? '', /same date/)
})

test('an amendment that could belong to two families is not linked', () => {
  const { links } = proposeFamilies([
    doc('m', 'MDDA Bye-laws 2016.pdf', { effectiveFrom: '2016-07-01' }),
    doc('h', 'HRDA Bye-laws 2016.pdf', { authority: 'HRDA', effectiveFrom: '2016-07-01' }),
    doc('go', 'GO 2022.pdf', { docType: 'government_order', authority: null, effectiveFrom: '2022-01-07', head: 'भवन निर्माण एवं विकास उपविधि में संशोधन' }),
  ])
  const go = links.find((l) => l.id === 'go')!
  assert.equal(go.amendsId, null)
  assert.match(go.evidence, /2 families could be the one/)
})

test('other states, kinds and national codes never join a family', () => {
  const { families } = proposeFamilies([
    doc('uk', 'Bye-laws 2016.pdf', { authority: null, effectiveFrom: '2016-01-01' }),
    doc('up', 'Bye-laws 2025.pdf', { authority: null, jurisdictionState: 'Uttar Pradesh', effectiveFrom: '2025-01-01' }),
    doc('mp', 'Master Plan 2025.pdf', { authority: null, docType: 'master_plan', effectiveFrom: '2018-01-01' }),
    doc('v1', 'NBC 2016 VOL1.pdf', { authority: null, jurisdictionState: null, docType: 'national_code', year: 2016 }),
    doc('v2', 'NBC 2016 VOL2.pdf', { authority: null, jurisdictionState: null, docType: 'national_code', year: 2016 }),
  ])
  assert.equal(families.length, 0)
})

test('page-range parts are not versions; a policy amendment amends no bylaws; a compiled "as amended" bylaws is an edition', () => {
  const { families, links } = proposeFamilies([
    doc('p1', 'BYE-LAWS-2011-Page01-9.pdf', { year: 2011 }),
    doc('p2', 'BYE-LAWS-2011-Page10-25.pdf', { year: 2011 }),
    doc('b2016', 'MDDA Bye-laws 2016.pdf', { effectiveFrom: '2016-07-01' }),
    doc('comp', 'MDDA Compiled_byelaws_uttarakhand.pdf', { docType: 'amendment', effectiveFrom: '2019-02-05', head: 'as amended' }),
    doc('ahp', 'Amendment in the AFFORDABLE_HOUSING_POLICY-22.7.2015.pdf', { docType: 'amendment', effectiveFrom: '2015-07-22', head: 'Affordable Housing Policy' }),
  ])
  const by = new Map(links.map((l) => [l.id, l]))
  assert.ok(!families.some((f) => f.editions.includes('p1') && f.editions.includes('p2')))
  assert.equal(by.get('comp')?.supersedesId, 'b2016')
  assert.equal(by.get('ahp'), undefined)
})

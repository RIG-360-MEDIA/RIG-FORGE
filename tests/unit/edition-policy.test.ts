// T4 edition awareness behind RAG_EDITION_POLICY (default off = behaviour on main).
// Fixtures mirror the registry projection (lib/registry/payload.ts): an amendment is never
// "latest in family", the base edition it amends is latest and lists it in amendedByNames.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  amendersOf, amendsOf, editionPolicyEnabled, insertAmendments, namedYears, namesOlderEdition, pullTargets,
} from '../../lib/rag/edition/policy'
import { editionMultiplier, hideSupersededUnits, isOlderEdition, reserveEditionSlots } from '../../lib/rag/v2/versions-v2'
import { searchLatestFirst, sourceLines, versionIndexFrom, versionLabel, versionOf } from '../../lib/rag/versions'
import type { RetrievedUnit, UnitPayload } from '../../lib/rag/v2/types'

const ON = { RAG_EDITION_POLICY: '1' }
const OFF = {}

const doc = (path: string, over: Record<string, unknown>) => ({
  path, fileName: path.split('/').pop(), docId: path, familyId: path, status: 'notified', effectiveFrom: null, year: null,
  superseded: false, amendedByNames: [], latestInFamily: true, copyOf: null, ...over,
})

const DOCS = [
  // NBC: base edition 2016 (amended, latest) and its Amendment No. 1 (2021, named in amendedByNames).
  doc('/c/NBC_Vol1.pdf', { familyId: 'nbc', status: 'amended', year: 2016, amendedByNames: ['NBC AMENDMENT.pdf'], docType: 'national_code' }),
  doc('/c/NBC AMENDMENT.pdf', { familyId: 'nbc', year: 2021, latestInFamily: false, docType: 'amendment' }),
  // Tripura: base 2017 and amendment rules 2019 in the same family but NOT in amendedByNames (registry gap).
  doc('/t/TBR-2017_0.pdf', { familyId: 'tr', status: 'amended', effectiveFrom: '2017-06-01', year: 2017 }),
  doc('/t/Tripura-Amend-2019.pdf', { familyId: 'tr', effectiveFrom: '2019-02-25', year: 2019, latestInFamily: false, docType: 'amendment' }),
  // UP: 2008 edition superseded by 2025.
  doc('/u/up2008.pdf', { familyId: 'up', status: 'superseded', superseded: true, year: 2008, latestInFamily: false, supersededByName: 'up2025.pdf' }),
  doc('/u/up2025.pdf', { familyId: 'up', effectiveFrom: '2025-07-03', year: 2025 }),
  // A same-content copy of the NBC amendment: never pulled in twice.
  doc('/c/copy/NBC AMENDMENT.pdf', { familyId: 'nbc', year: 2021, latestInFamily: false, copyOf: '/c/NBC AMENDMENT.pdf' }),
]
const index = () => versionIndexFrom(DOCS as Array<Record<string, unknown>>)

const hit = (path: string, chunkIndex = 1, score = 0.9) => ({
  path, server: 'WD', fileName: path.split('/').pop()!, chunkIndex, score, text: 't', organizationId: 'o', matchType: 'hybrid' as const,
})
const payload = (over: Partial<UnitPayload>): UnitPayload => ({
  organizationId: 'o', server: 'WD', path: '/p.pdf', fileName: 'p.pdf', chunkIndex: 0, text: 't', ...over,
})

test('flag: unset, 0 and garbage are off; 1 and true are on', () => {
  assert.equal(editionPolicyEnabled(OFF), false)
  assert.equal(editionPolicyEnabled({ RAG_EDITION_POLICY: '0' }), false)
  assert.equal(editionPolicyEnabled({ RAG_EDITION_POLICY: 'maybe' }), false)
  assert.equal(editionPolicyEnabled(ON), true)
  assert.equal(editionPolicyEnabled({ RAG_EDITION_POLICY: ' TRUE ' }), true)
})

test('B1: off keeps main (an amendment counts as older, penalty 0.5); on, only a superseded edition is older and it is hidden (0)', () => {
  const amendment = payload({ familyId: 'nbc', latestInFamily: false, superseded: false })
  const superseded = payload({ familyId: 'up', latestInFamily: false, superseded: true })
  const base = payload({ familyId: 'nbc', latestInFamily: true, superseded: false })
  assert.equal(isOlderEdition(amendment, OFF), true)
  assert.equal(editionMultiplier(amendment, false, 0.5, OFF), 0.5)
  assert.equal(isOlderEdition(amendment, ON), false)
  assert.equal(editionMultiplier(amendment, false, 0.5, ON), 1)
  assert.equal(isOlderEdition(superseded, ON), true)
  assert.equal(editionMultiplier(superseded, false, 0.5, ON), 0, 'hidden, owner decision 16 Dec')
  assert.equal(editionMultiplier(superseded, false, 0.5, OFF), 0.5)
  assert.equal(editionMultiplier(superseded, true, 0.5, ON), 1)
  assert.equal(isOlderEdition(base, ON), false)
})

test('history slots on: an amendment is a current unit, the superseded edition the older one', () => {
  const u = (pointId: string, p: Partial<UnitPayload>) => ({ pointId, payload: payload(p) }) as unknown as RetrievedUnit
  const ranked = [
    u('a', { familyId: 'f', latestInFamily: true }), u('b', { familyId: 'f', latestInFamily: true }),
    u('am', { familyId: 'f', latestInFamily: false }), u('old', { familyId: 'f', superseded: true, latestInFamily: false }),
  ]
  assert.deepEqual(reserveEditionSlots(ranked, 2, ON).map((x) => x.pointId), ['a', 'old'])
})

test('amendersOf: amendedByNames and newer non-superseded family members; never copies or older editions', () => {
  const idx = index()
  assert.deepEqual([...amendersOf(idx, '/c/NBC_Vol1.pdf')], ['/c/NBC AMENDMENT.pdf'])
  assert.deepEqual([...amendersOf(idx, '/t/TBR-2017_0.pdf')], ['/t/Tripura-Amend-2019.pdf'])
  assert.deepEqual([...amendersOf(idx, '/u/up2025.pdf')], [])
  assert.deepEqual([...amendersOf(idx, '/u/up2008.pdf')], [], 'a superseded edition is not pulled up to')
  assert.deepEqual([...amendersOf(idx, '/x/unknown.pdf')], [])
})

test('amendsOf: the editions a document changes (for labels)', () => {
  const idx = index()
  assert.deepEqual(amendsOf(idx, '/c/NBC AMENDMENT.pdf'), ['NBC_Vol1.pdf'])
  assert.deepEqual(amendsOf(idx, '/t/Tripura-Amend-2019.pdf'), ['TBR-2017_0.pdf'])
  assert.deepEqual(amendsOf(idx, '/u/up2025.pdf'), [])
})

test('pullTargets: amenders of bases in the hits, inside the scope, not already present', () => {
  const idx = index()
  const scope = new Set(['/c/NBC_Vol1.pdf', '/c/NBC AMENDMENT.pdf', '/t/TBR-2017_0.pdf', '/u/up2025.pdf'])
  assert.deepEqual([...pullTargets(idx, [hit('/c/NBC_Vol1.pdf'), hit('/t/TBR-2017_0.pdf')], scope)], ['/c/NBC AMENDMENT.pdf'])
  assert.deepEqual([...pullTargets(idx, [hit('/c/NBC_Vol1.pdf'), hit('/c/NBC AMENDMENT.pdf')], scope)], [])
  assert.deepEqual([...pullTargets(idx, [hit('/c/NBC_Vol1.pdf')], undefined)], ['/c/NBC AMENDMENT.pdf'])
})

test('insertAmendments: best amending passage right before its base; length kept; at most two', () => {
  const idx = index()
  const hits = [hit('/x/a.pdf'), hit('/t/TBR-2017_0.pdf', 5), hit('/t/TBR-2017_0.pdf', 7), hit('/c/NBC_Vol1.pdf'), hit('/x/b.pdf')]
  const found = [hit('/t/Tripura-Amend-2019.pdf', 3, 0.85), hit('/t/Tripura-Amend-2019.pdf', 4, 0.84), hit('/c/NBC AMENDMENT.pdf', 2, 0.83)]
  const out = insertAmendments(hits, found, idx)
  assert.deepEqual(out.map((h) => `${h.path.split('/').pop()}#${h.chunkIndex}`),
    ['a.pdf#1', 'Tripura-Amend-2019.pdf#3', 'TBR-2017_0.pdf#5', 'TBR-2017_0.pdf#7', 'NBC AMENDMENT.pdf#2'])
  assert.equal(out.length, hits.length)
  assert.deepEqual(insertAmendments(hits, [], idx), hits)
  assert.equal(insertAmendments(hits, found, idx, 1).filter((h) => h.path.includes('AMEND') || h.path.includes('Amend')).length, 1)
})

test('named years: a year in the question that names a superseded edition in scope', () => {
  const idx = index()
  assert.deepEqual(namedYears('FAR under the UP bylaws 2008 and NBC-2016?'), [2008, 2016])
  assert.deepEqual(namedYears('a 1200 sq m plot, 12.5 m road'), [])
  assert.equal(namesOlderEdition('FAR under the UP bylaws 2008', idx, ['/u/up2008.pdf', '/u/up2025.pdf']), true)
  assert.equal(namesOlderEdition('FAR under the UP bylaws 2025', idx, ['/u/up2008.pdf', '/u/up2025.pdf']), false)
  assert.equal(namesOlderEdition('FAR under the UP bylaws 2008', idx, ['/u/up2025.pdf']), false)
})

const result = (hits: ReturnType<typeof hit>[]) => ({ hits, constraints: { topics: [] } as never, allMatched: true })

test('searchLatestFirst on: one extra search over the missing amenders, inserted before the base', async () => {
  const idx = index()
  const all = ['/c/NBC_Vol1.pdf', '/c/NBC AMENDMENT.pdf', '/u/up2025.pdf']
  const seen: string[][] = []
  const res = await searchLatestFirst({
    index: idx, question: 'scissors staircase as exit', scope: { paths: all, preferred: new Set(all) }, env: ON,
    run: async (s) => {
      seen.push(s!.paths)
      return s!.paths.length === 1 ? result([hit('/c/NBC AMENDMENT.pdf', 2, 0.83)]) : result([hit('/u/up2025.pdf'), hit('/c/NBC_Vol1.pdf', 9)])
    },
  })
  assert.deepEqual(seen, [all, ['/c/NBC AMENDMENT.pdf']])
  assert.deepEqual(res.hits.map((h) => h.path), ['/u/up2025.pdf', '/c/NBC AMENDMENT.pdf'])
})

test('searchLatestFirst off: one search, hits as found (main behaviour)', async () => {
  const idx = index()
  const all = ['/c/NBC_Vol1.pdf', '/c/NBC AMENDMENT.pdf', '/u/up2025.pdf']
  const seen: string[][] = []
  const res = await searchLatestFirst({
    index: idx, question: 'scissors staircase as exit', scope: { paths: all, preferred: new Set(all) }, env: OFF,
    run: async (s) => { seen.push(s!.paths); return result([hit('/u/up2025.pdf'), hit('/c/NBC_Vol1.pdf', 9)]) },
  })
  assert.deepEqual(seen, [all])
  assert.deepEqual(res.hits.map((h) => h.path), ['/u/up2025.pdf', '/c/NBC_Vol1.pdf'])
})

test('searchLatestFirst: an extra-search failure keeps the first result', async () => {
  const idx = index()
  const all = ['/c/NBC_Vol1.pdf', '/c/NBC AMENDMENT.pdf']
  let calls = 0
  const res = await searchLatestFirst({
    index: idx, question: 'q', scope: { paths: all, preferred: new Set(all) }, env: ON,
    run: async () => { if (calls++) throw new Error('qdrant down'); return result([hit('/c/NBC_Vol1.pdf')]) },
  })
  assert.deepEqual(res.hits.map((h) => h.path), ['/c/NBC_Vol1.pdf'])
})

test('searchLatestFirst: a question naming a superseded edition\'s year searches it (history) only when on', async () => {
  const idx = index()
  const all = ['/u/up2008.pdf', '/u/up2025.pdf']
  for (const [env, mode] of [[ON, 'history'], [OFF, 'latest']] as const) {
    const res = await searchLatestFirst({
      index: idx, question: 'ground coverage under the UP bylaws 2008', scope: { paths: all, preferred: new Set(all) }, env,
      run: async (s) => result(s!.paths.includes('/u/up2008.pdf') ? [hit('/u/up2008.pdf')] : [hit('/u/up2025.pdf')]),
    })
    assert.equal(res.versionMode, mode)
  }
})

test('labels on: an amendment says what it amends and that it is in force; off: unchanged', () => {
  const idx = index()
  const on = versionOf('/c/NBC AMENDMENT.pdf', idx, null, ON)
  assert.deepEqual(on.amends, ['NBC_Vol1.pdf'])
  assert.match(versionLabel(on), /\[AMENDMENT of NBC_Vol1\.pdf, in force: where it gives a figure for the same case, its figure applies\]/)
  const off = versionOf('/c/NBC AMENDMENT.pdf', idx, null, OFF)
  assert.equal(off.amends, undefined)
  assert.equal(versionLabel(off), ' (year 2021)')
  const line = sourceLines('Yes, if enclosed [1].', [{ ...on, fileName: 'NBC AMENDMENT.pdf' }], 'q')
  assert.equal(line, '**Source:** NBC AMENDMENT.pdf, year 2021 — amends NBC_Vol1.pdf (in force) [1]')
  // Hindi
  assert.match(sourceLines('हाँ [1]', [{ ...on, fileName: 'NBC AMENDMENT.pdf' }], 'क्या सीढ़ी'), /NBC_Vol1\.pdf में संशोधन \(लागू\)/)
})

// Owner decision 16 Dec 2026 (program/decisions/2026-12-16-owner-hide-superseded-editions.md): "Hide them".
// A superseded edition is out of default search and answers, reachable when the question names its
// year or asks for history; a partly amended base stays searchable; nothing is deleted.

test('hide: a superseded edition is excluded by default even when its family\'s current edition is out of scope (on)', async () => {
  const idx = index()
  const before = JSON.stringify([...idx])
  const seen: string[][] = []
  // Only the 2008 edition answers: main falls back to it (labelled); the policy keeps it hidden.
  const run = async (s?: { paths: string[] }) => { seen.push(s!.paths); return s!.paths.includes('/u/up2008.pdf') ? result([hit('/u/up2008.pdf')]) : result([]) }
  const all = ['/u/up2008.pdf', '/u/up2025.pdf', '/x/other.pdf']
  const on = await searchLatestFirst({ index: idx, question: 'ground coverage for a 300 sq m plot', scope: { paths: all, preferred: new Set(all) }, env: ON, run })
  assert.deepEqual(on.hits, [])
  assert.ok(seen.every((p) => !p.includes('/u/up2008.pdf')), 'never searched')
  // Family's current edition NOT in scope: main searches the superseded one; the policy does not.
  seen.length = 0
  const onlyOld = ['/u/up2008.pdf', '/x/other.pdf']
  const on2 = await searchLatestFirst({ index: idx, question: 'ground coverage', scope: { paths: onlyOld, preferred: new Set(onlyOld) }, env: ON, run })
  assert.deepEqual(on2.hits, [])
  assert.ok(seen.every((p) => !p.includes('/u/up2008.pdf')))
  const off = await searchLatestFirst({ index: idx, question: 'ground coverage for a 300 sq m plot', scope: { paths: all, preferred: new Set(all) }, env: OFF, run })
  assert.equal(off.versionMode, 'older-fallback')
  assert.equal(off.hits[0]?.path, '/u/up2008.pdf')
  assert.equal(JSON.stringify([...idx]), before, 'nothing removed from the registry index')
})

test('hide: a search with no scope list drops superseded hits (on), keeps them (off)', async () => {
  const idx = index()
  const run = async () => result([hit('/u/up2008.pdf'), hit('/u/up2025.pdf')])
  const on = await searchLatestFirst({ index: idx, question: 'ground coverage', env: ON, run })
  assert.deepEqual(on.hits.map((h) => h.path), ['/u/up2025.pdf'])
  const off = await searchLatestFirst({ index: idx, question: 'ground coverage', env: OFF, run })
  assert.deepEqual(off.hits.map((h) => h.path), ['/u/up2025.pdf', '/u/up2008.pdf'])
})

test('hide: a question naming the superseded edition\'s year reaches it, labelled superseded', async () => {
  const idx = index()
  const all = ['/u/up2008.pdf', '/u/up2025.pdf']
  const res = await searchLatestFirst({
    index: idx, question: 'ground coverage under the UP bylaws 2008', scope: { paths: all, preferred: new Set(all) }, env: ON,
    run: async (s) => result(s!.paths.includes('/u/up2008.pdf') ? [hit('/u/up2008.pdf')] : [hit('/u/up2025.pdf')]),
  })
  assert.deepEqual(res.hits.map((h) => h.path), ['/u/up2025.pdf', '/u/up2008.pdf'])
  assert.match(versionLabel(versionOf('/u/up2008.pdf', idx, null, ON)), /SUPERSEDED by up2025\.pdf/)
})

test('hide: a partly amended base edition is still returned, its amendment first', async () => {
  const idx = index()
  const all = ['/t/TBR-2017_0.pdf', '/t/Tripura-Amend-2019.pdf']
  const res = await searchLatestFirst({
    index: idx, question: 'front open space for a shop', scope: { paths: all, preferred: new Set(all) }, env: ON,
    run: async (s) => result(s!.paths.length === 1 ? [hit('/t/Tripura-Amend-2019.pdf', 4)] : [hit('/t/TBR-2017_0.pdf', 5), hit('/t/TBR-2017_0.pdf', 6), hit('/x/z.pdf')]),
  })
  assert.deepEqual(res.hits.map((h) => `${h.path.split('/').pop()}#${h.chunkIndex}`), ['Tripura-Amend-2019.pdf#4', 'TBR-2017_0.pdf#5', 'TBR-2017_0.pdf#6'])
})

test('hide (v2): superseded units leave the list unless history is asked; off keeps them', () => {
  const u = (pointId: string, p: Partial<UnitPayload>) => ({ pointId, payload: payload(p) }) as unknown as RetrievedUnit
  const units = [u('cur', { familyId: 'f', latestInFamily: true }), u('old', { familyId: 'f', superseded: true }), u('am', { familyId: 'f', latestInFamily: false })]
  assert.deepEqual(hideSupersededUnits(units, 'ground coverage', ON).map((x) => x.pointId), ['cur', 'am'])
  assert.deepEqual(hideSupersededUnits(units, 'compare with the previous bylaws', ON).map((x) => x.pointId), ['cur', 'old', 'am'])
  assert.deepEqual(hideSupersededUnits(units, 'ground coverage', OFF).map((x) => x.pointId), ['cur', 'old', 'am'])
})

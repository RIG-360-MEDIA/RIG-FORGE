// Lineage tooling for S2.02 (plan P2 ST2.02.00-03): the untouched random
// draw, the review pack, the consistency check and the correction SQL. All
// pure; the scripts in scripts/registry-review/ read the registry read-only.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  checkLineage, drawLineageRand, emitCorrectionsSql, lineageLinks, mergePack, supersessionPhrases,
  type LineageRow, type PackProposal, type ReviewedRow,
} from '../../lib/registry/lineage'

const r = (id: string, familyId: string | null, over: Partial<LineageRow> = {}): LineageRow => ({
  id, fileName: `${id}.pdf`, familyId, workId: familyId ? `w-${familyId}` : `w-${id}`, status: 'notified', supersedesId: null, amendsId: null,
  effectiveFrom: null, validFrom: null, validTo: null, reviewStatus: 'approved', reviewNote: null, instrumentKind: 'principal', version: 1, ...over,
})

// 30 families of 2 editions each.
const rows: LineageRow[] = Array.from({ length: 30 }, (_, i) => [
  r(`f${i}-old`, `fam${i}`, { status: 'superseded', effectiveFrom: '2010-01-01' }),
  r(`f${i}-new`, `fam${i}`, { supersedesId: `f${i}-old`, effectiveFrom: '2020-01-01' }),
]).flat().concat([r('single', 'famS')])

test('lineage-rand: only families with >= 2 editions, none touched by gold; seeded; reserve disjoint', () => {
  const links = lineageLinks(rows)
  assert.ok(links.every((l) => l.familyId !== 'famS'), 'a one-edition family has no lineage link')
  const gold = new Set(['f0-new', 'f1-old'])
  const a = drawLineageRand(rows, gold, 'seed-1', 10)
  const b = drawLineageRand(rows, gold, 'seed-1', 10)
  assert.deepEqual(a, b, 'the seed reproduces the draw')
  assert.ok(![...a.main, ...a.reserve].some((l) => l.familyId === 'fam0' || l.familyId === 'fam1'), 'no drawn family is gold-touched')
  assert.deepEqual(a.excludedFamilies, ['fam0', 'fam1'])
  const ids = new Set(a.main.map((l) => l.id))
  assert.ok(a.reserve.every((l) => !ids.has(l.id)), 'reserve disjoint from the main draw')
  assert.equal(a.main.length, 10)
  assert.notDeepEqual(drawLineageRand(rows, gold, 'seed-2', 10).main.map((l) => l.id), a.main.map((l) => l.id))
  // Fewer eligible links than asked: all are used, and the count says so.
  const all = drawLineageRand(rows, gold, 'seed-1', 1000)
  assert.equal(all.main.length, all.eligible)
  assert.equal(all.reserve.length, 0)
})

test('supersession phrases in English and Hindi, with the quote', () => {
  const hits = supersessionPhrases('In supersession of the Bye-laws, 2008, and of G.O. No. 12. ... उपविधि 2011 का अधिक्रमण करते हुए; संशोधन 2019')
  assert.deepEqual(hits.map((h) => h.kind), ['supersedes', 'supersedes', 'amends'])
  assert.match(hits[0]!.quote, /In supersession of the Bye-laws, 2008/)
})

test('review pack on 5 documents: one row per document, conflicts flagged, no row without evidence', () => {
  const proposals: PackProposal[] = [
    { docId: 'a', source: 'sandbox-2026-12-09', proposedStatus: 'superseded', proposedSuccessor: 'b', evidence: 'p1: "in supersession of"' },
    { docId: 'a', source: 'text', proposedStatus: 'notified', proposedSuccessor: null, evidence: 'p1: "w.e.f. 2010"' },
    { docId: 'b', source: 'older-jsonl', proposedStatus: 'notified', proposedSuccessor: null, evidence: 'pair with a' },
    { docId: 'c', source: 'text', proposedStatus: 'superseded', proposedSuccessor: 'd', evidence: '' },
    { docId: 'd', source: 'sandbox-2026-12-09', proposedStatus: 'notified', proposedSuccessor: null, evidence: 'p2: "अधिक्रमण"' },
    { docId: 'e', source: 'sandbox-2026-12-09', proposedStatus: 'superseded', proposedSuccessor: 'd', evidence: 'p1: "superseded by"' },
  ]
  const current = new Map(['a', 'b', 'c', 'd', 'e'].map((id) => [id, r(id, 'fam')]))
  const pack = mergePack(proposals, current)
  assert.deepEqual(pack.map((p) => p.docId), ['a', 'b', 'c', 'd', 'e'])
  const a = pack.find((p) => p.docId === 'a')!
  assert.match(a.conflict, /status: superseded \(sandbox-2026-12-09\) vs notified \(text\)/)
  assert.equal(pack.find((p) => p.docId === 'c')!.needsReading, true, 'no evidence: needs reading, never silently accepted')
  assert.ok(pack.every((p) => typeof p.evidence === 'string'))
})

test('consistency check: cycles, two in force overlapping, superseded without a successor or note', () => {
  const ok = checkLineage([r('x1', 'F', { status: 'superseded', validFrom: '2010-01-01', validTo: '2020-01-01' }), r('x2', 'F', { supersedesId: 'x1', validFrom: '2020-01-01' })])
  assert.deepEqual(ok, [])
  const cycle = checkLineage([r('c1', 'C', { supersedesId: 'c2' }), r('c2', 'C', { supersedesId: 'c1' })])
  assert.match(cycle.join(' '), /cycle/)
  const overlap = checkLineage([r('o1', 'O', { validFrom: '2010-01-01' }), r('o2', 'O', { validFrom: '2015-01-01' })])
  assert.match(overlap.join(' '), /overlap/)
  const orphan = checkLineage([r('s1', 'S', { status: 'superseded' })])
  assert.match(orphan.join(' '), /no successor/)
  assert.deepEqual(checkLineage([r('s1', 'S', { status: 'superseded', reviewNote: 'successor not in library: UK 2025 not yet downloaded' })]), [])
})

test('correction SQL: explicit ids, version-guarded, only reviewed rows approved, revert restores', () => {
  const before = new Map([['a', r('a', 'fam', { status: 'notified', version: 4 })], ['b', r('b', 'fam', { version: 2 })], ['z', r('z', 'fam')]])
  const reviewed: ReviewedRow[] = [
    { docId: 'a', decision: 'accept', status: 'superseded', successor: 'b', familyId: 'fam', workId: null, validFrom: '2008-04-01', validTo: '2016-07-01', reviewer: 'architect-1', reviewedAt: '2026-12-20', note: "p1 'in supersession'" },
    { docId: 'z', decision: 'reject', status: 'superseded', successor: null, familyId: null, workId: null, validFrom: null, validTo: null, reviewer: 'architect-1', reviewedAt: '2026-12-20', note: 'wrong pair' },
    { docId: 'b', decision: 'accept', status: 'notified', successor: null, familyId: 'fam', workId: null, validFrom: null, validTo: null, reviewer: '', reviewedAt: '', note: '' },
  ]
  const { forward, revert, applied, skipped } = emitCorrectionsSql(reviewed, before, { organizationId: 'trijya', file: '2026-12-20-rag-lineage-corrections.sql' })
  assert.deepEqual(applied, ['a'])
  assert.deepEqual(skipped.map((s) => s.docId), ['z', 'b'], 'a rejected row and a row with no reviewer are not applied')
  assert.match(forward, /WHERE "id" = 'a' AND "organizationId" = 'trijya'/)
  assert.match(forward, /"version" <> 4/, 'refuses if the row changed since the pack')
  assert.match(forward, /"reviewStatus" = 'approved', "reviewedBy" = 'architect-1'/)
  assert.match(forward, /"supersedesId" = 'a'/, 'the successor points at the edition it supersedes')
  assert.match(forward, /daterange\('2008-04-01', '2016-07-01', '\[\)'\)/)
  assert.match(forward, /'p1 ''in supersession'''/, 'quotes escaped')
  assert.match(forward, /INSERT INTO public\."RagDocumentHistory"/)
  assert.ok(!/LIKE|ILIKE|IN \(SELECT/.test(forward), 'no pattern updates')
  assert.match(revert, /"status" = 'notified'/)
  assert.match(revert, /"reviewStatus" = 'approved'/)
})

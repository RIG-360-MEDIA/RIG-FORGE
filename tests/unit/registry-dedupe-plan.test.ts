import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildDedupePlan, planToMarkdown, type PlanRow } from '../../lib/registry/dedupe-plan'

const row = (id: string, path: string, o: Partial<PlanRow> = {}): PlanRow => ({
  id, server: 'S', path, fileName: path.split('/').pop()!, status: 'in_force', docType: 'bylaws',
  jurisdictionState: 'Uttar Pradesh', year: 2008, familyId: null, title: null, duplicateOfPath: null, ...o,
})

const rows: PlanRow[] = [
  row('a', '/up/one.pdf', { status: 'unknown' }),
  row('b', '/up/two.pdf'),                                   // same bytes as a, known status -> canonical
  row('c', '/up/three.pdf', { duplicateOfPath: '/up/one.pdf' }), // same bytes as a: link correct but points at non-canonical
  row('d', '/or/regs-2019.pdf', { jurisdictionState: 'Odisha', year: 2019, title: 'Regulations Bhubaneswar 2019' }),
  row('e', '/or/notice.pdf', { jurisdictionState: 'Odisha', year: 2019, title: 'Regulations Bhubaneswar 2019', duplicateOfPath: '/or/regs-2019.pdf' }), // different bytes, same work
  row('f', '/or/policy.pdf', { jurisdictionState: 'Odisha', docType: 'policy', year: 2015, title: 'Housing policy', duplicateOfPath: '/or/regs-2019.pdf' }), // different work
  row('g', '/x/lonely.pdf', { duplicateOfPath: '/gone.pdf' }),
  row('h', '/x/nohash.pdf', { duplicateOfPath: '/x/lonely.pdf' }),
]
const hashes: Record<string, string> = { a: 'H1', b: 'H1', c: 'H1', d: 'H2', e: 'H3', f: 'H4', g: 'H5' } // h has no hash

test('byte-identical groups: canonical by explicit rule, redundant count', () => {
  const plan = buildDedupePlan(rows, hashes)
  assert.equal(plan.summary.identicalGroups, 1)
  assert.equal(plan.summary.redundantFiles, 2)
  const g = plan.groups[0]!
  assert.equal(g.canonicalId, 'b')
  assert.match(g.canonicalRule, /status/)
  assert.deepEqual(g.redundantIds.sort(), ['a', 'c'])
})

test('canonical choice is deterministic regardless of row order', () => {
  const p1 = buildDedupePlan(rows, hashes)
  const p2 = buildDedupePlan([...rows].reverse(), hashes)
  assert.equal(p1.groups[0]!.canonicalId, p2.groups[0]!.canonicalId)
})

test('copyOf links: correct, retarget, not byte-identical (same work / different work), dangling, no hash', () => {
  const byId = new Map(buildDedupePlan(rows, hashes).links.map((l) => [l.docId, l]))
  assert.equal(byId.get('c')!.verdict, 'identical_but_not_canonical')
  assert.equal(byId.get('e')!.verdict, 'wrong_not_identical')
  assert.equal(byId.get('e')!.sameWork, true)
  assert.equal(byId.get('e')!.suggestion, 'replace_with_family_link')
  assert.equal(byId.get('f')!.verdict, 'wrong_not_identical')
  assert.equal(byId.get('f')!.sameWork, false)
  assert.equal(byId.get('f')!.suggestion, 'remove_link')
  assert.equal(byId.get('g')!.verdict, 'wrong_target_missing')
  assert.equal(byId.get('h')!.verdict, 'unverifiable_no_hash')
})

test('missing links: redundant file with no copyOf gets an add suggestion', () => {
  const plan = buildDedupePlan(rows, hashes)
  const add = plan.proposedChanges.find((c) => c.docId === 'a')
  assert.deepEqual(add && { op: add.op, to: add.copyOfId }, { op: 'set_copyOf', to: 'b' })
  assert.equal(plan.proposedChanges.find((c) => c.docId === 'b'), undefined)
})

test('plan is never applied: carries applied=false and a markdown summary', () => {
  const plan = buildDedupePlan(rows, hashes)
  assert.equal(plan.applied, false)
  assert.match(planToMarkdown(plan), /NOT APPLIED/)
  assert.equal(plan.summary.wrongLinks, 3)
})

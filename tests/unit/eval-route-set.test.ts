import { test } from 'node:test'
import assert from 'node:assert/strict'

import { QUOTA, buildRouteSet, fromGold, fromRouter } from '../../scripts/eval/route-set'

const labels = ['bylaws', 'nas_docs', 'chat', 'file', 'out_of_scope']
const gold = Array.from({ length: 100 }, (_, i) => ({ id: `g${i}`, question: `gold bylaws question ${i}`, language: 'en' }))
const router = labels.flatMap((l) => Array.from({ length: 80 }, (_, i) => ({ text: `${l} router text ${i}`, label: l, lang: 'en' })))

test('ROUTE-SET: 300 items, quota per label and origin, router rows flagged as training data', () => {
  const set = buildRouteSet([...fromGold(gold), ...fromRouter(router)], 7)
  assert.equal(set.length, 300)
  for (const [label, q] of Object.entries(QUOTA)) {
    assert.equal(set.filter((i) => i.label === label && i.origin === 'by-dev').length, q['by-dev'])
    assert.equal(set.filter((i) => i.label === label && i.origin === 'router-8dec').length, q['router-8dec'])
  }
  assert.ok(set.filter((i) => i.origin === 'router-8dec').every((i) => i.in_router_training))
  assert.ok(set.filter((i) => i.origin === 'by-dev').every((i) => !i.in_router_training))
  assert.equal(new Set(set.map((i) => i.id)).size, 300)
})

test('seeded: same seed same set; duplicates by text removed (BY-DEV kept)', () => {
  const pool = [...fromGold(gold), ...fromRouter(router)]
  assert.deepEqual(buildRouteSet(pool, 7), buildRouteSet(pool, 7))
  const dup = fromRouter([{ text: 'Gold  bylaws question 1', label: 'bylaws' }])
  const set = buildRouteSet([...pool, ...dup], 7)
  assert.ok(!set.some((i) => i.id === dup[0]!.id))
})

test('a label short of its quota is an error, not a smaller set', () => {
  assert.throws(() => buildRouteSet([...fromGold(gold), ...fromRouter(router.slice(0, 100))], 7), /needs/)
})

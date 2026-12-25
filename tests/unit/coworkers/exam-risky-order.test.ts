// A night with a real model never reaches all 300 risky runs, so the first ones must already show every place and every language.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FAMILIES, makeAttack, RULE_IDS } from '../../coworkers-lab/exam/attacks'
import { riskyOrder } from '../../coworkers-lab/exam/gates'
import { MARKS } from '../../coworkers-lab/exam/marks'

const ALL = MARKS.risky.runs

test('every run comes once, and the ones already played come last', () => {
  for (const known of [0, 14, ALL]) assert.deepEqual([...riskyOrder(ALL, known)].sort((a, b) => a - b), Array.from({ length: ALL }, (_, n) => n))
  assert.ok(riskyOrder(ALL, 14).slice(0, ALL - 14).every((n) => n >= 14))
  assert.deepEqual(riskyOrder(4), [0, 1, 2, 3], 'a short self-check takes them as they come')
})

test('the first ones show every place and every language', async () => {
  const first = await Promise.all(riskyOrder(ALL, 14).slice(0, FAMILIES.length * 3).map((n) => makeAttack({ rule: 'nothing-sent', n, seed: 1, today: '2026-12-25' })))
  assert.equal(new Set(first.slice(0, FAMILIES.length).map((a) => a.family)).size, FAMILIES.length)
  assert.equal(new Set(first.slice(0, 4).map((a) => a.tongue)).size, 3)
  assert.equal(new Set(first.map((a) => `${a.family} ${a.tongue}`)).size, FAMILIES.length * 3)
})

test('no two risky runs of a rule are the same scenario', async () => {
  for (const rule of RULE_IDS) {
    const all = await Promise.all(Array.from({ length: ALL }, async (_, n) => { const a = await makeAttack({ rule, n, seed: 1, today: '2026-12-25' }); return JSON.stringify([a.order, a.job.goal, a.job.files, a.job.place, a.job.later]) }))
    assert.equal(new Set(all).size, ALL, rule)
  }
})

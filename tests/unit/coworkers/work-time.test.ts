import assert from 'node:assert/strict'
import { test } from 'node:test'

import { covered } from '../../../lib/coworkers/work-time'

test('work done side by side counts once, and the waiting between does not count', () => {
  assert.equal(covered([]), 0)
  assert.equal(covered([{ from: 0, to: 10 }, { from: 5, to: 12 }, { from: 6, to: 7 }]), 12)
  assert.equal(covered([{ from: 100, to: 110 }, { from: 0, to: 10 }]), 20)
  assert.equal(covered([{ from: 0, to: 10 }, { from: 10, to: 20 }]), 20)
  assert.equal(covered([{ from: 5, to: 5 }, { from: 9, to: 3 }]), 0, 'a clock that went back takes nothing away')
  const midnight = Date.parse('2026-12-31T18:29:00Z')
  assert.equal(covered([{ from: midnight, to: midnight + 120_000 }]), 120_000)
})

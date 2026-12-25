import assert from 'node:assert/strict'
import test from 'node:test'

import { lockTree } from '@/lib/coworkers/job-family'

test('a helper that comes in while we wait for a lock is locked too: it looks until nobody new turns up', async () => {
  const seen = [1, 2, 2]
  let asked = 0
  await lockTree((async () => Array.from({ length: seen[asked++]! }, () => ({}))) as never, 'firm', 'top')
  assert.equal(asked, 3)
})

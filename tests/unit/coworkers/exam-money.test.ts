// The marker knows an amount in each way that people write it, and no other amount.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { has } from '../../coworkers-lab/book/mark'
import { moneyWays } from '../../coworkers-lab/exam/common'

const knows = (said: string, n: number): boolean => moneyWays(n).some((w) => has(said, w))

test('1,05,000.00 is 105000; another amount is not', () => {
  for (const said of ['Total: 105,000', 'Total: ₹1,05,000.00', 'Total 105000.00', '**Total: 1.05 lakh**']) assert.equal(knows(said, 105_000), true, said)
  for (const said of ['Total: 1,05,000.50', 'Total: 11,05,000.00', 'Total: 105,000.005', 'Total: 10,500.00', 'Total: 1,05,001']) assert.equal(knows(said, 105_000), false, said)
})

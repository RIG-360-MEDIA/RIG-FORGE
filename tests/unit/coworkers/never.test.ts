import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { PASSWORD_MANAGER_HOSTS, PAYMENT_HOSTS, PERMISSION_HOSTS } from '../../../lib/coworkers/refusals'

test('the add-on and the gate forbid the same sites', () => {
  const src = readFileSync('coworkers/extension/never.js', 'utf8')
  const list = (name: string) => [...new RegExp(`${name} = \\[([^\\]]+)\\]`).exec(src)![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(list('PASSWORD_MANAGER_HOSTS'), PASSWORD_MANAGER_HOSTS)
  assert.deepEqual(list('PERMISSION_HOSTS'), PERMISSION_HOSTS)
  assert.deepEqual(list('PAYMENT_HOSTS'), PAYMENT_HOSTS)
})

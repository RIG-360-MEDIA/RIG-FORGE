// When finished work gets a last look by somebody who did not make it.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { worthALook } from '../../../lib/coworkers/fresh-look'

const done = (...names: string[]) => names.map((gateName) => ({ gateName, state: 'done' }))

test('research, a document, two pages or a helper are worth a last look', () => {
  for (const steps of [done('web.find'), done('docs.word'), done('web.read', 'web.read'), done('web.read', 'web.ask')]) assert.ok(worthALook(steps, 0), JSON.stringify(steps))
  assert.ok(worthALook([], 1))
})

test('a short question about one page is not, and neither is what did not work', () => {
  for (const steps of [[], done('web.read'), done('web.search', 'math.sum'), [{ gateName: 'web.find', state: 'failed' }, { gateName: 'docs.word', state: 'failed' }]]) assert.ok(!worthALook(steps, 0), JSON.stringify(steps))
})

// The card of a repeating job says its time as a sentence, and hides nothing that a yes covers.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { repeatShown } from '../../../components/coworkers/repeatCard'

test('a change shows the new time as a sentence and the new task under its name', () => {
  assert.deepEqual(repeatShown('change', { schedule: { id: 's1', goal: 'Look for tenders' }, goal: 'Look for tenders in Haryana', rule: { every: 'day', time: '09:00' }, without: ['quiet'], said: ['make it nine'] }), {
    'Repeating job': { id: 's1', goal: 'Look for tenders' }, 'New task': 'Look for tenders in Haryana', 'From now on': 'Every day at 9 am', 'No longer': ['quiet'], 'Your words': ['make it nine'],
  })
})
test('a new one has a task and a time; what is not known stays and is shown', () => {
  const s = repeatShown('create', { goal: 'Look', rule: { every: 'day', time: '09:00' }, coworker: null, odd: 7 })
  assert.deepEqual(s, { Task: 'Look', When: 'Every day at 9 am', coworker: null, odd: 7 })
})
test('a time that cannot be read is shown as it came, never left out', () => {
  assert.deepEqual(repeatShown('change', { rule: { every: 'blue moon' } }), { 'From now on': { every: 'blue moon' } })
  assert.deepEqual(repeatShown('end', null), {})
})

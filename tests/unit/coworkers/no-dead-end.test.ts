// After an answer of the person the coworker must know the way to the thing it asked about (found by the exam, research-mail).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { personTool } from '../../../lib/coworkers/tools-person'
import { describe } from '../../../lib/coworkers/words'

test('an answer is not a yes, and the words under it say how the person can give one', () => {
  const said = describe({ status: 'done', result: { answers: [{ question: 'May I email her?', answer: 'Yes, send it' }] } } as never, { gateName: 'person.ask', step: 't3c0' } as never)
  assert.match(said, /May I email her\? → Yes, send it/)
  assert.match(said, /not a yes to send, change or delete/)
  assert.match(said, /call its tool now: the person then sees a card/)
})

test('the tool for questions says that a yes for sending is not asked there', () => {
  assert.match(personTool().actions.ask!.describe ?? '', /Never ask here whether you may send, change or delete something: call that tool/)
})

// Several choices in one question: what may come back for it, and what a question for one answer still refuses.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { answerFor, personTool } from '../../../lib/coworkers/tools-person'

const args = { questions: [{ question: 'Which papers go along?', choices: ['Plan', 'Bill', 'बिल की प्रति'], many: true }, { question: 'When?' }] }

test('several ticks come back as a list and as one line for everybody who reads only the line', () => {
  assert.deepEqual(answerFor(args, [['Plan', 'बिल की प्रति'], 'Monday']), { answers: [{ question: 'Which papers go along?', answer: 'Plan; बिल की प्रति', chosen: ['Plan', 'बिल की प्रति'] }, { question: 'When?', answer: 'Monday' }] })
  assert.deepEqual(answerFor(args, ['Bill', 'Monday']), { answers: [{ question: 'Which papers go along?', answer: 'Bill', chosen: ['Bill'] }, { question: 'When?', answer: 'Monday' }] })
  assert.deepEqual((answerFor(args, [[' Plan ', 'and the photos'], 'Monday'])!.answers as Array<{ chosen: string[] }>)[0]!.chosen, ['Plan', 'and the photos'], 'own words next to ticks')
})

test('no tick, an empty one, the same twice, too many, or a list where one answer is asked: refused', () => {
  for (const given of [[], [''], ['Plan', ' '], ['Plan', 'plan'], Array.from({ length: 11 }, (_, i) => `n${i}`), ['x'.repeat(1200), 'y'.repeat(1200)]]) assert.equal(answerFor(args, [given, 'Monday']), null, JSON.stringify(given).slice(0, 40))
  assert.equal(answerFor(args, [['Plan'], ['Monday']]), null)
  assert.equal(answerFor({ questions: [{ question: 'Which one?', choices: ['A', 'B'] }] }, [['A', 'B']]), null)
  assert.equal(answerFor({ questions: [{ question: 'Which one?', choices: ['A', 'B'] }] }, [['A']]), null)
  assert.equal(answerFor(args, [['Plan']]), null)
  assert.equal(answerFor({ what: 'Sign in' }, [['done']]), null)
  assert.equal(answerFor({ what: 'Sign in' }, ['done', ['x']]), null)
})

test('the coworker can ask so, and an old question without it is read as before', () => {
  const ask = personTool().actions.ask!
  assert.ok(ask.args.safeParse(args).success)
  assert.ok(ask.args.safeParse({ questions: [{ question: 'Which one?', choices: ['A', 'B'] }] }).success)
  assert.ok(!ask.args.safeParse({ questions: [{ question: 'Which one?', many: 'yes' }] }).success)
})

// An answer about the fire rules of a city was built on a law that had been replaced four years before.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lawLine, lawsIn, lawsNotLooked } from '@/lib/coworkers/law'
import { T, TOOLS, World } from './engine-world'

const names = (t: string): string[] => lawsIn(t).map((l) => `${l.name} ${l.year}`)

test('laws are found by name and year, each once, whatever stands around them', () => {
  assert.deepEqual(names('Under the Sample Fire Service Act, 2009, s.15 it needs one. See Sample Fire Service Act 2009. The Unified Building Bye Laws (UBBL) 2016 say more.'), ['Sample Fire Service Act 2009', 'Unified Building Bye Laws 2016'])
  assert.deepEqual(names('Rules: https://a.example/rules-2024 of the Right of Children to Free Education Act, 2009'), ['Right of Children to Free Education Act 2009'])
  assert.deepEqual(names('The act of 2009 was long. We act in 2010. The rules, 2 of them. Act 2009.'), [])
  assert.ok(lawsIn(`${'Aa '.repeat(20_000)}Act, 2009`).length <= 1, 'long texts are no trouble')
})

test('a law counts as looked at when a search named it and asked whether it holds', () => {
  const text = 'It follows the Sample Fire Service Act, 2009.'
  assert.equal(lawsNotLooked(text, ['{"words":"Sample fire service act 2009 section 15"}']).length, 1)
  assert.equal(lawsNotLooked(text, ['{"words":"Other Building Act repealed"}']).length, 1)
  // A replaced law had amendments too, and a search for them does not tell that it is gone.
  assert.equal(lawsNotLooked(text, ['{"words":"Sample Fire Service Act 2009 amendment 2020 section 15"}']).length, 1)
  assert.equal(lawsNotLooked(text, ['{"words":"Sample Fire Service Act 2009 repealed or replaced by"}']).length, 0)
  assert.equal(lawLine(lawsNotLooked(text, [])), 'Not checked whether still in force: Sample Fire Service Act, 2009.')
  assert.equal(lawLine([]), null)
})

const tools = [...TOOLS.filter((t) => t.gateName !== 'web.search'), T('web.search', 'R', true)]
const OLD = 'The office gives it under the Sample Fire Service Act, 2009.'

test('it is sent back once to look whether the law still holds, and answers from the new one', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.search', { words: 'fire office' }]] : a.n === 2 ? OLD : a.n === 3 ? [['web.search', { words: 'Sample Fire Service Act 2009 repealed or replaced by' }]] : 'The office gives it under the Sample Fire and Emergency Act, 2022, which replaced the one of 2009.'), (_n, x) => ({ text: String(x.words) }), { tools })
  const r = await w.run()
  assert.match(w.asks[2]!.last, /nothing you did looked whether each is still in force[^]*- Sample Fire Service Act, 2009/)
  assert.ok('answer' in r && r.answer.includes('2022') && !r.answer.includes('Sample Fire Service Act, 2009.'), JSON.stringify(r).slice(0, 400))
})

test('when it does not look, the person reads that; a job without the web is not asked', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.search', { words: 'fire office' }]] : OLD), (_n, x) => ({ text: String(x.words) }), { tools })
  const r = await w.run()
  assert.ok('answer' in r && r.answer.includes('Not checked whether still in force: Sample Fire Service Act, 2009.'), JSON.stringify(r).slice(0, 400))
  const none = new World(() => OLD)
  const n = await none.run()
  assert.ok('answer' in n && !n.answer.includes('Not checked whether'))
})

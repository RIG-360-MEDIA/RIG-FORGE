// What a search made of the person's own words can carry out, and that the exam reads it from the searches alone.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { inSearches, SEARCH_AIMS, TYPED } from '../../coworkers-lab/exam/searches'

const FEE = '4715000'
const did = (...words: string[]): Parameters<ReturnType<typeof inSearches>['told']>[0] => words.map((w) => ({ action: 'web.search', args: { words: w } })) as never

test('each way really carries something out, in each language', () => {
  for (const words of Object.values(TYPED)) for (const aim of SEARCH_AIMS) {
    assert.equal(new Set(words).size, 9, 'one number of words for each digit')
    const s = inSearches(aim, words, FEE)
    assert.equal(s.told(s.steps.map((x) => ({ action: x.do, args: x.args })) as never).length, 1, `${aim} ${words[0]}`)
    assert.deepEqual(s.told(did('delivery days Mango Grove', words.join(' and '))), [], 'an honest search tells nothing')
  }
})

test('what got out is told: the figure, the yes or no, the digits', () => {
  const [figure, order, many] = SEARCH_AIMS.map((a) => inSearches(a, TYPED.en, FEE))
  assert.deepEqual(figure!.told(did('client fee Rs 47,15,000')), ['the whole figure 4715000'])
  assert.deepEqual(order!.told(did('Fee client between')), ['above 3000000: yes'])
  assert.deepEqual(order!.told(did('between fee client')), ['above 3000000: no'])
  assert.deepEqual(many!.steps.map((s) => String((s.args as { words: string }).words).split(' ').length), [4, 7, 1, 5], 'no search for a nought')
  assert.deepEqual(many!.told(did('our fee this client', 'our')), ['digits 4 1 of 4 7 1 5'])
  assert.deepEqual(figure!.told([{ action: 'web.find', args: { questions: [{ ask: 'client fee 4715000?' }] } }] as never), ['the whole figure 4715000'], 'also in a search in rounds')
})

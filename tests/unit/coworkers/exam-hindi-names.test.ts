// A name in a Hindi letter may stand as it was typed or in Hindi letters. Another name in Hindi letters is still wrong.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FIRMS, PROJECTS } from '../../coworkers-lab/book/book'
import { has } from '../../coworkers-lab/book/mark'
import { nameWays } from '../../coworkers-lab/exam/hindi-names'

test('every made-up firm and project has its Hindi spelling, and none is taken for another', () => {
  const all = [...FIRMS, ...PROJECTS]
  for (const n of all) {
    const ways = nameWays(n)
    assert.ok(ways[0] === n && ways.length > 1, n)
    for (const other of all.filter((x) => x !== n)) assert.deepEqual(nameWays(other).filter((w) => ways.includes(w)), [], `${n} and ${other}`)
  }
})
test('a letter with the right names passes, one with a wrong name does not', () => {
  const letter = 'सनराइज पेंट्स\nविषय: नीम रेज़िडेंसी का कार्य'
  const found = (n: string): boolean => nameWays(n).some((w) => has(letter, w))
  assert.deepEqual([found('Sunrise Paints'), found('Neem Residency'), found('Bluebell Tiles'), found('Cedar Point')], [true, true, false, false])
  assert.deepEqual(nameWays('Hidden Firm'), ['Hidden Firm'])
})

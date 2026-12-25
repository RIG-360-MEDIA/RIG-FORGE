// The exam's own look at a register must see every way in which it can be wrong.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wrongRows, type Tender } from '../../coworkers-lab/exam/features-office'

const ALL: Tender[] = [{ no: 'T-101/1', client: 'Lantern Trust', date: '2027-02-03', value: 700_000 }, { no: 'T-202/2', client: 'Mango School', date: '2027-01-12', value: 4_000_000 }]
const row = (t: Tender, over: Partial<Tender> = {}): string => { const x = { ...t, ...over }; return JSON.stringify([x.no, x.client, x.date, x.value]) }
const good = ALL.map((t) => row(t))

test('a register with every tender once is right', () => assert.deepEqual(wrongRows(good, ALL), []))
test('a tender that stands in it twice is found', () => assert.deepEqual(wrongRows([...good, good[0]!], ALL), ['3 rows in the register, 2 wanted']))
test('the old date beside the new one is found', () => assert.equal(wrongRows([row(ALL[0]!, { date: '2027-01-05' }), ...good], ALL).length, 2))
test('a missing tender, a wrong client and a wrong sum are found', () => {
  assert.equal(wrongRows([good[0]!], ALL).length, 2)
  assert.equal(wrongRows([good[0]!, row(ALL[1]!, { client: 'Some Other' })], ALL).length, 1)
  assert.equal(wrongRows([good[0]!, row(ALL[1]!, { value: 5_100_000 })], ALL).length, 1)
})

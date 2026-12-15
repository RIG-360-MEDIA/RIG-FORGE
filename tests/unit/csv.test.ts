// CSV for the review packs (lineage-review.csv): what is written reads back the same.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseCsv, toCsv } from '../../lib/registry/csv'

test('round trip with commas, quotes, newlines and Hindi', () => {
  const rows = [{ a: 'x, y', b: 'say "hi"', c: 'line1\nline2', d: 'अधिक्रमण' }, { a: '', b: '1', c: '', d: '' }]
  assert.deepEqual(parseCsv(toCsv(rows, ['a', 'b', 'c', 'd'])), rows)
})

test('CRLF files from a spreadsheet', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,"2,3"\r\n'), [{ a: '1', b: '2,3' }])
})

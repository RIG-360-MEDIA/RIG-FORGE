import assert from 'node:assert/strict'
import { test } from 'node:test'

import { changesIn } from '../../../lib/coworkers/step-result'

const row = (n: number) => ({ place: `Page ${n}`, was: 'old', now: 'new' })
test('old stands beside new, and what is still empty is said', () => {
  assert.deepEqual(changesIn({ file: 'f1', name: 'Letter.docx', changed: [row(1)], stillOpen: ['b2 Date'] }), { rows: [row(1)], more: 0, open: ['b2 Date'] })
})
test('a long list is cut and says how many are left out', () => {
  const c = changesIn({ changed: Array.from({ length: 80 }, (_, i) => row(i)), changedInAll: 200 })!
  assert.deepEqual([c.rows.length, c.more], [60, 140])
})
test('codes in a file do not come onto the page, and one cell cannot fill it', () => {
  const c = changesIn({ changed: [{ place: 'Line 1', was: 'password: Abc123!x', now: 'x'.repeat(5000) }] })!
  assert.ok(!c.rows[0]!.was.includes('Abc123'))
  assert.equal(c.rows[0]!.now.length, 400)
})
test('steps that changed no file, and tables with their own form, give nothing', () => {
  for (const r of [null, 'x', { changed: true }, { changed: [] }, { changed: [{ key: 'a', row: 1, before: 1, after: 2 }] }, { changed: [], stillOpen: [] }]) assert.equal(changesIn(r), null)
})

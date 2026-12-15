// S5.11: an answer splits into text and case tables; no table -> unchanged single segment.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { splitTables } from '../../../lib/ui/p5/case-table'

test('no table: one markdown segment, text unchanged', () => {
  const t = 'The FAR is 1.5 [1].\n\n- a\n- b'
  assert.deepEqual(splitTables(t), [{ kind: 'md', text: t }])
})
test('intro, table, trailing note', () => {
  const s = splitTables('Every case:\n\n| Case | FAR | Source |\n| --- | --- | --- |\n| a | 1 | Doc, p. 2, current [1] |\n| b | 2 | Doc, current [1] |\n\nCheck the document.')
  assert.deepEqual(s.map((x) => x.kind), ['md', 'table', 'md'])
  assert.equal(s[1]!.kind === 'table' && s[1].table.rows.length, 2)
})

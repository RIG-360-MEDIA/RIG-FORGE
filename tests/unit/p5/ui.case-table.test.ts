// S5.11: case table parsing, sorting and source column.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderCaseTable } from '../../../lib/rag/answer-v2/answer-modes'
import { parseMarkdownTable, parseSource, sortRows, sourceColumn } from '../../../lib/ui/p5/case-table'

const md = renderCaseTable([
  { label: 'plot 150-250 sq m', values: [{ label: 'FAR', value: '1.5' }], source: { document: 'Bylaws 2019', page: 12, status: 'notified, current', cite: 1 } },
  { label: 'plot above 250 sq m', values: [{ label: 'FAR', value: '2.25' }], source: { document: 'Bylaws 2011', status: 'superseded', cite: 2 } },
  { label: 'plot to 150 sq m', values: [{ label: 'FAR', value: '10' }], source: { document: 'Bylaws 2019', page: 4, status: 'notified, current', cite: 1 } },
], { missingParameter: 'plot area' })

test('parses the server case table', () => {
  const t = parseMarkdownTable(md)!
  assert.deepEqual(t.headers, ['Case', 'FAR', 'Source'])
  assert.equal(t.rows.length, 3)
  assert.equal(sourceColumn(t.headers), 2)
})

test('numeric sort is by number, both directions, input not mutated', () => {
  const t = parseMarkdownTable(md)!
  const before = JSON.stringify(t.rows)
  assert.deepEqual(sortRows(t.rows, 1, 'asc').map((r) => r[1]), ['1.5', '2.25', '10'])
  assert.deepEqual(sortRows(t.rows, 1, 'desc').map((r) => r[1]), ['10', '2.25', '1.5'])
  assert.equal(JSON.stringify(t.rows), before)
})

test('empty cells sort last in either direction', () => {
  const rows = [['a', '-'], ['b', '3'], ['c', '1']]
  assert.equal(sortRows(rows, 1, 'asc')[2]![0], 'a')
  assert.equal(sortRows(rows, 1, 'desc')[2]![0], 'a')
})

test('source cell: document, page, status, cite', () => {
  assert.deepEqual(parseSource('Bylaws 2019, p. 12, notified, current [1]'), { document: 'Bylaws 2019', page: 12, status: 'notified, current', cite: 1 })
  assert.deepEqual(parseSource('Bylaws 2011, superseded [2]'), { document: 'Bylaws 2011', page: null, status: 'superseded', cite: 2 })
  assert.equal(parseSource('नियम 2019, पृष्ठ 7, अधिसूचित [3]').page, 7)
})

test('not a table -> null', () => {
  assert.equal(parseMarkdownTable('just text | with a pipe'), null)
})

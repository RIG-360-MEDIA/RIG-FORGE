// Plan section 5 (boundary): 12+ cases in a case table; cells sanitised (gap A7).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderCaseTable, sanitizeCell, type CaseRow } from '../../../lib/rag/answer-v2/answer-modes'

test('answer-modes.manycases: 14 cases give 14 rows, every row with its source', () => {
  const rows: CaseRow[] = Array.from({ length: 14 }, (_, i) => ({
    label: `band ${i + 1}`,
    values: [{ label: 'FAR', value: String(1 + i / 10) }],
    source: { document: 'T.pdf', page: i + 1, status: 'notified', cite: (i % 3) + 1 },
  }))
  const lines = renderCaseTable(rows).split('\n').filter((l) => l.startsWith('| band'))
  assert.equal(lines.length, 14)
  assert.ok(lines.every((l) => /\[\d\] \|$/.test(l)))
})

test('gap A7: a cell cannot carry a link, an image, HTML or break the table', () => {
  assert.equal(sanitizeCell('[click](https://evil.example/x)'), 'click')
  assert.equal(sanitizeCell('![x](https://evil.example/p.png)60%'), '60%')
  assert.equal(sanitizeCell('<img src=x onerror=alert(1)>1.5'), '1.5')
  assert.equal(sanitizeCell('see https://evil.example now'), 'see now')
  assert.equal(sanitizeCell('a | b\nc'), 'a b c')
  assert.equal(sanitizeCell('javascript:alert(1)'), '')
  const t = renderCaseTable([{ label: '<b>x</b>', values: [{ label: 'FAR|x', value: '[1.5](http://e)' }], source: { document: 'D<script>.pdf', status: 'ok', cite: 1 } }])
  assert.doesNotMatch(t, /<|http|\]\(/)
})

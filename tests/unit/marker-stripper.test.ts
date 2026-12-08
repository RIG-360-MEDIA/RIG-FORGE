// Gap D5: the internal NOT_IN_DOCUMENTS marker never reaches the user.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { markerStripper } from '../../lib/rag/answer'

function run(chunks: string[]): string {
  let out = ''
  const s = markerStripper('NOT_IN_DOCUMENTS', (d) => { out += d })
  for (const c of chunks) s.push(c)
  s.end()
  return out
}

test('D5: marker removed whole, split across chunks, and at the end', () => {
  assert.equal(run(['FAR is 1.75 [1]. NOT_IN_DOCUMENTS']), 'FAR is 1.75 [1]. ')
  assert.equal(run(['FAR is 1.75 [1]. NOT_IN', '_DOCU', 'MENTS and more']), 'FAR is 1.75 [1].  and more')
  assert.equal(run(['N', 'O', 'T_IN_DOCUMENTS']), '')
})

test('D5: text that only looks like the start of the marker is released', () => {
  assert.equal(run(['Setback: NOTE ', 'that 3 m applies']), 'Setback: NOTE that 3 m applies')
  assert.equal(run(['ends with NOT']), 'ends with NOT')
})

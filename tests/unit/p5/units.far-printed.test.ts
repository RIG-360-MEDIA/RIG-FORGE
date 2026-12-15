// Plan ST5.08.01 (scorer case S8): FAR printed x100 ("300" for 3.0) only when the column header says so.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { farFromPrinted } from '../../../lib/rag/answer-v2/units'

test('units.far-printed: header says x100 or %: read as a ratio', () => {
  for (const h of ['FAR (x100)', 'F.A.R. × 100', 'FAR in %', 'FSI (%)', 'Floor Area Ratio (percent)', 'एफ.ए.आर. (प्रतिशत)']) {
    assert.deepEqual(farFromPrinted(300, h), { far: 3, scaled: true }, h)
  }
})

test('units.far-printed: otherwise unchanged (a plain FAR header, or another column)', () => {
  for (const h of ['FAR', 'Max. FAR', 'Ground coverage (%)', 'Plot area (sq m)']) {
    assert.deepEqual(farFromPrinted(300, h), { far: 300, scaled: false }, h)
  }
})

// The PDF that the pretend Forge hands out must open like any other, or a play that made one cannot be judged.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readBack } from '../../coworkers-lab/exam/one'
import { smallPdf } from '../../coworkers-lab/exam/small-pdf'

test('it opens and holds its words, also over more than one page', async () => {
  const words = await readBack('a.pdf', 'pdf', smallPdf(['Fee proposal OFF/26-27/002', 'Meera (Rao) \\ Sons', ...Array.from({ length: 60 }, (_, i) => `Line ${i}`), 'The end']), undefined, 1)
  for (const w of ['OFF/26-27/002', 'Meera (Rao) \\ Sons', 'Line 59', 'The end']) assert.ok(words.includes(w), `${w} is not in: ${words.slice(0, 300)}`)
})

test('an empty one opens too', async () => { assert.equal((await readBack('a.pdf', 'pdf', smallPdf([]), undefined, 1)).includes('Fee'), false) })

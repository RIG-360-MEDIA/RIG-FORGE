// A text with a place nobody filled in does not go out.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { leftOpen } from '../../../lib/coworkers/left-open'
import { nextMove } from '../../../lib/coworkers/words'

test('places that only a template has stop it, wherever in the details they stand', () => {
  for (const text of ['Dear [Name],', 'Dear [Client Name],', 'Hello {{first_name}}', 'The fee is ₹ ____ in all', 'Rs. XXXX per month', 'Lorem ipsum dolor', 'Yours, <your name>', 'On [insert date] we meet', 'Total #REF!']) {
    for (const args of [{ to: 'a@b.example', subject: 'x', text }, { fields: [{ label: 'Remarks', value: text }] }]) assert.match(leftOpen(args, []).stop ?? '', /^left-open: "/, text)
  }
  assert.match(nextMove('left-open: "[Name]"'), /never filled in/)
})

test('honest words are pointed at and not stopped', () => {
  for (const text of ['The venue is to be confirmed.', 'Date: TBC', 'You wrote TBD there. Which date do you mean?']) {
    const got = leftOpen({ text }, [])
    assert.deepEqual([got.stop, got.notes.length, got.notes[0]!.kind], [undefined, 1, 'warn'], text)
  }
})

test('ordinary writing passes: footnotes, drawing numbers, tags, quotes', () => {
  for (const text of ['as said in [1] and [sic]', 'Sheet A-101 [P1]', 'if a < b and c > d', 'Really?', 'Room 3 [ground floor]', '₹ 4,50,000 in all', 'नमस्ते, बैठक सोमवार को है।', 'see #12 and #14'])
    assert.deepEqual(leftOpen({ text }, []), { notes: [] }, text)
})

test('what the person typed that way is theirs: only a word on the card', () => {
  const got = leftOpen({ text: 'Dear [Name], this is the pattern' }, ['send Ravi our pattern: Dear [name], this is'])
  assert.deepEqual([got.stop, got.notes.length], [undefined, 1])
})

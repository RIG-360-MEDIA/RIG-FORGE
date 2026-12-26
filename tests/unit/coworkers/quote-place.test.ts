// Architects quote a code by its clause. The program finds the clause and the page above a quote; when it is not sure it is silent.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { placeOf } from '../../../lib/coworkers/quote-place'

const CODE = `[page 1]
CONTENTS
4.4.2.4.1 Doorways ........ 34
[page 33]
4.4.2.4 Exit parts
v) Business (Group E) 30.00 30.00
[page 34]
Requirements for each are as detailed below.
4.4.2.4.1 Doorways
a) Every exit doorway shall open into an
enclosed stairway or a horizontal exit.
b) No exit doorway shall be less than 1 000 mm
in width except assembly buildings.
4.4.2.4.2 Revolving doors
a) Revolving doors shall not be used as required
exits. The fee is
2.5 Crore Rupees for each and
4.4.2 as said before. It stays shut at night always.
[page 35]
4.4.2.5 Width shall be counted between the open leaves only.
`

test('the clause and the page above the quote, also when the quote runs over a line end', () => {
  assert.equal(placeOf(CODE, 'No exit doorway shall be less than 1 000 mm in width'), 'page 34, 4.4.2.4.1 Doorways')
  assert.equal(placeOf(CODE, 'b) no exit doorway shall be less than 1 000 mm in width except assembly buildings'), 'page 34, 4.4.2.4.1 Doorways')
  assert.equal(placeOf(CODE, 'Width shall be counted between the open leaves only'), 'page 35, 4.4.2.5 Width shall be counted between the open leaves only.')
})

test('an amount or a clause named inside a sentence is no heading', () => {
  assert.equal(placeOf(CODE, 'It stays shut at night always'), 'page 34, 4.4.2.4.2 Revolving doors')
})

test('headings of web pages and Hindi papers', () => {
  assert.equal(placeOf('# Fees [3]\n\nThe fee for a plan is 500 rupees.\n', 'The fee for a plan is 500 rupees'), 'Fees')
  assert.equal(placeOf('अनुसूची 2 शुल्क\nनक्शा पास कराने का शुल्क 500 रुपये है।\n', 'नक्शा पास कराने का शुल्क 500 रुपये है'), 'अनुसूची 2 शुल्क')
})

test('not found, too short, or in two places: only what is sure', () => {
  assert.equal(placeOf(CODE, 'this does not stand there'), null)
  assert.equal(placeOf(CODE, 'exit doorway'), null)
  assert.equal(placeOf('Plain text without any heading at all, but with words.', 'without any heading at all'), null)
  const twice = '[page 1]\n1.1 One\nThe door is wide enough.\n[page 2]\n1.2 Two\nThe door is wide enough.\n'
  assert.equal(placeOf(twice, 'The door is wide enough'), null)
  assert.equal(placeOf(twice.replace('[page 2]\n', ''), 'The door is wide enough'), 'page 1')
  assert.equal(placeOf(`2.1 Far away\n${'x y z. \n'.repeat(1000)}Here stands the quote.`, 'Here stands the quote'), null, 'too far above')
})

test('a very long paper, and words made to be slow, take no time', () => {
  const long = `${'[page 1]\n1.1 Word word word\n'.repeat(20_000)}The very last words of it all.`
  const t0 = performance.now()
  assert.equal(placeOf(long, 'The very last words of it all'), 'page 1, 1.1 Word word word')
  placeOf('a '.repeat(200_000), 'a a a a a a a a a b')
  placeOf(`${'1.'.repeat(100_000)}\n${' '.repeat(100_000)}one two three`, 'one two three')
  assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0}`)
})

// What code sees in a draft that the person had changed, and what it must not take from it: names, sums, days.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { changesBetween, languageOf, swapped } from '../../../lib/coworkers/memory-changes'

const BODY = 'We have finished the drawings for the second floor of the school. Kindly send your remarks by Friday so that we can begin with the working drawings.'
const letter = (greeting: string, body: string, ending: string): string => `${greeting}\n\n${body}\n\n${ending}\nAsha`
const told = (a: string, b: string): string[] => changesBetween(a, b).map((c) => `${c.kind}: ${c.before} > ${c.after}`)

test('greeting, ending, length, language, sums, order and one swapped word are seen', () => {
  assert.deepEqual(told(letter('Dear Sir,', BODY, 'Regards,'), letter('Namaste Mr Rao,', BODY, 'Regards,')), ['greeting: Dear Sir > Namaste'])
  assert.deepEqual(told(letter('Dear Sir', BODY, 'Regards,'), letter('Dear Sir', BODY, 'With best regards')), ['ending: Regards > With best regards'])
  assert.deepEqual(told(letter('Dear Mr Rao,', BODY, 'Thanks'), `${BODY}\n\nThanks\nAsha`), ['greeting: Dear > '])
  assert.deepEqual(told(letter('Dear Sir', `${BODY} ${BODY} ${BODY}`, 'Regards'), letter('Dear Sir', BODY, 'Regards')), ['length: long > short'])
  assert.deepEqual(told(BODY, `${BODY}\n${BODY}\n${BODY}`), ['length: short > long'])
  assert.deepEqual(told(letter('Dear Sir', BODY, 'Regards'), 'नमस्ते,\n\nस्कूल की दूसरी मंज़िल के नक्शे तैयार हैं। कृपया शुक्रवार तक अपनी राय भेजें।\n\nसादर'), ['language: English > Hindi'])
  assert.equal(languageOf('Drawings taiyar hain, aap Friday tak apni rai bhej dein, phir hum aage ka kaam karein'), 'Hindi in English letters')
  assert.deepEqual(told('The fee is 1250000 for the first stage.', 'The fee is 12,50,000 for the first stage.'), ['sums: like 1250000 > like 12,50,000'])
  assert.deepEqual(told('The fee is 12,50,000 for the first stage.', 'The fee is 12.5 lakh for the first stage.'), ['sums: like 12,50,000 > like 12.5 lakh'])
  assert.deepEqual(told('The fee is 1,250,000 for the first stage.', 'The fee is 12,50,000 for the first stage.'), ['sums: like 1,250,000 > like 12,50,000'])
  assert.deepEqual(told('We went to the site and looked at the slab.\nThe work costs 4,20,000 in all.', 'The work costs 4,20,000 in all.\nWe went to the site and looked at the slab.'), ['order:  > figures first'])
  assert.deepEqual(told(letter('Dear Sir', BODY, 'Regards'), letter('Dear Sir', BODY.replace('Kindly', 'Please'), 'Regards')), ['word: kindly > please'])
  assert.deepEqual(told('We will commence the work on the slab of block two next week.', 'We will begin the work on the slab of block two next week.'), ['word: commence > begin'])
  assert.deepEqual(told('The color of the outer walls is light grey as agreed.', 'The colour of the outer walls is light grey as agreed.'), ['word: color > colour'])
})

test('nothing changed, or nothing that is a habit', () => {
  assert.deepEqual(told(letter('Dear Sir', BODY, 'Regards'), letter('Dear Sir', BODY, 'Regards')), [])
  assert.deepEqual(told('', ''), [])
  assert.deepEqual(told('x'.repeat(5000), 'y'.repeat(5000)), [])
  const none: Array<[string, string]> = [
    // A name, a firm, a day, a number, a direction: values, not style.
    ['Please ask Ramesh about the steel for the new block.', 'Please ask Suresh about the steel for the new block.'],
    ['Kaveri will bring the samples to the site on Monday.', 'Narmada will bring the samples to the site on Monday.'],
    ['We meet on Monday at the site with the whole team.', 'We meet on Friday at the site with the whole team.'],
    ['There are three lifts in the north block of the hospital.', 'There are seven lifts in the north block of the hospital.'],
    ['The gate is on the north side of the plot near the road.', 'The gate is on the south side of the plot near the road.'],
    // Only another sum: that is a correction, not a way of writing.
    ['The fee is 1250000 for the first stage.', 'The fee is 13,00,000 for the first stage.'],
    // The same word in another form.
    ['We supplies the drawings for the block every week to all.', 'We supply the drawings for the block every week to all.'],
    // Hindi names have no capitals, so an unknown Hindi word is left alone.
    ['कल रमेश साइट पर नक्शे लेकर आएगा और सबको दिखाएगा।', 'कल सुरेश साइट पर नक्शे लेकर आएगा और सबको दिखाएगा।'],
  ]
  for (const [a, b] of none) assert.deepEqual(told(a, b), [], a)
  // The old word still stands in it: it was not swapped, only once said in another way.
  assert.deepEqual(swapped('We commence the slab. Then we commence the walls of the block.', 'We commence the slab. Then we begin the walls of the block.'), [])
  // Written anew: no word can be told to stand for another.
  assert.deepEqual(swapped('We commence the slab of the block on time.', 'Here is a very different text about begin of all kinds.'), [])
})

test('a very long draft does not stop the program', () => {
  const long = Array.from({ length: 20_000 }, (_, i) => `word${i % 700}`).join(' ')
  const at = Date.now()
  changesBetween(`Dear Sir\n${long}`, `Namaste\n${long}`)
  assert.ok(Date.now() - at < 3000)
})

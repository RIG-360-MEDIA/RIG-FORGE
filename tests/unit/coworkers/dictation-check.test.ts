// Tidying dictated words: the model may put commas and leave out sounds. Any other difference throws its text away (PJ4).
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { doubtAbout, piecesOf } from '../../../lib/coworkers/dictation-check'

/** Thirty dictated texts with sizes and sums, and a good clean form of each. */
const GOOD: Array<[string, string]> = [
  ['um room one is 12 by 14 and uh room two is 10 by 12', 'Room one is 12 by 14 and room two is 10 by 12.'],
  ['the slab is 230 mm thick', 'The slab is 230 mm thick.'],
  ['send send the bill of 1,20,000 rupees', 'Send the bill of 120,000 rupees.'],
  ['the fee is 12.5 lakh you know plus 18% tax', 'The fee is 12.5 lakh, plus 18% tax.'],
  ['do not change the 450 mm beam', 'Do not change the 450 mm beam.'],
  ["don't order more than 40 bags", 'Do not order more than 40 bags.'],
  ['meet on friday at 4:30 with asha', 'Meet on Friday at 4:30 with Asha.'],
  ['the plot is 40 by 60 feet the plot is 40 by 60 feet facing east', 'The plot is 40 by 60 feet, the plot is 40 by 60 feet, facing east.'],
  ['we need twenty five chairs and and three tables', 'We need twenty five chairs and three tables.'],
  ['pay 45000 now and 55000 on 12/01/2027', 'Pay 45000 now, and 55000 on 12/01/2027.'],
  ['कमरा १२ बाय १४ है', 'कमरा 12 बाय 14 है।'],
  ['उम फीस बारह लाख है', 'फीस बारह लाख है।'],
  ['kal nahi parso bhejna 230 wala', 'Kal nahi, parso bhejna 230 wala.'],
  ['the rate is ₹850 per square foot', 'The rate is ₹850 per square foot.'],
  ['height is 3.2 metres width is 2.4 metres', 'Height is 3.2 metres. Width is 2.4 metres.'],
  ['use M25 concrete and Fe500 steel', 'Use M25 concrete and Fe500 steel.'],
  ['uh the door is 900 by 2100', 'The door is 900 by 2100.'],
  ['i mean the second floor has 4 flats', 'The second floor has 4 flats.'],
  ['total is 7 lakh 35 thousand', 'Total is 7 lakh 35 thousand.'],
  ['add 10% for waste not 15%', 'Add 10% for waste, not 15%.'],
  ['the window is is 1500 wide', 'The window is 1500 wide.'],
  ['minus 5 degrees at night', 'Minus 5 degrees at night.'],
  ['call at 9:15 tomorrow', 'Call at 9:15 tomorrow.'],
  ['there are 3 pumps of 7.5 hp', 'There are 3 pumps of 7.5 hp.'],
  ['order the 16 mm bars never the 12 mm bars', 'Order the 16 mm bars, never the 12 mm bars.'],
  ['quote 2026-114 is for 88,400', 'Quote 2026-114 is for 88,400.'],
  ['the lift costs forty lakh', 'The lift costs forty lakh.'],
  ['parking for 22 cars and 60 bikes', 'Parking for 22 cars and 60 bikes.'],
  ['hmm the wall is nine inches', 'The wall is nine inches.'],
  ['stairs have 18 steps of 150 mm', 'The stairs have 18 steps of 150 mm.'],
]
test('thirty dictated texts with sizes and sums: a clean form that says the same is taken', () => {
  assert.equal(GOOD.length, 30)
  for (const [a, b] of GOOD) assert.equal(doubtAbout(a, b), null, `${a} -> ${b}`)
})
test('and in each of them any changed number is thrown away', () => {
  let tried = 0
  for (const [a, b] of GOOD) for (const m of b.matchAll(/\d+/g)) {
    const other = [m[0].length > 1 && m[0] !== [...m[0]].reverse().join('') ? [...m[0]].reverse().join('') : `${m[0]}1`, String(Number(m[0]) + 1), '']
    for (const o of other) { tried++; assert.notEqual(doubtAbout(a, b.slice(0, m.index) + o + b.slice(m.index + m[0].length)), null, `${b}: ${m[0]} -> ${o}`) }
  }
  assert.ok(tried > 100, String(tried))
})
test('turned numbers, lost "not", other days, other names, other words and answers are thrown away', () => {
  const bad: Array<[string, string, string]> = [
    ['the slab is 230 mm', 'The slab is 320 mm.', 'numbers'], ['room 12 by 14', 'Room 14 by 12.', 'numbers'], ['rooms 1,2', 'Rooms 12.', 'numbers'],
    ['do not send it', 'Do send it.', 'numbers'], ['send it', 'Do not send it.', 'numbers'], ['kal mat bhejna', 'Kal bhejna.', 'numbers'], ['काम नहीं हुआ', 'काम हुआ।', 'numbers'],
    ['meet on monday', 'Meet on Tuesday.', 'numbers'], ['twenty chairs', 'Thirty chairs.', 'numbers'], ['five lakh', 'Five crore.', 'numbers'], ['pay 5 now', 'Pay ₹5 now.', 'numbers'],
    ['send it to asha', 'Send it to Usha.', 'words'], ['the big plot', 'The large plot.', 'words'], ['send the bill', 'Send the bill to the client.', 'words'],
    ['send the bill to the client', 'Send the bill.', 'words'], ['what is the fee', 'What is the fee? It depends on the plot size and on the work.', 'too-long'], ['hello there', '', 'empty'],
    ['see the plan', 'See the plan: https://a.example', 'signs'], ['see the plan', '**See the plan**', 'signs'], ['yes', 'Yes. '.repeat(30), 'too-long'],
  ]
  for (const [a, b, why] of bad) assert.equal(doubtAbout(a, b), why, `${a} -> ${b}`)
  // A name of the firm counts even where a doubled word could go.
  assert.equal(doubtAbout('call Bora Bora today', 'Call Bora today.'), null)
  assert.equal(doubtAbout('call Bora Bora today', 'Call Bora today.', ['Bora Bora']), 'names')
})
test('numbers are read the same in both writings', () => {
  assert.deepEqual(piecesOf('1,20,000 and १२ and -5'), ['120000', 'and', '12', 'and', '-5'])
  assert.deepEqual(piecesOf("Can't, won't, didn't"), ['can', 'not', 'will', 'not', 'did', 'not'])
})

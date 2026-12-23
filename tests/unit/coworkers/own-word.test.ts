import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ownWords } from '../../../lib/coworkers/own-word'
import { habit, onlyOnce } from '../../../lib/coworkers/repeat-offer'

// Tuesday, 22 December 2026, half past eleven in India.
const AT = new Date('2026-12-22T06:00:00Z')
const read = (t: string) => ownWords(t, AT).map((w) => [w.what, w.on, w.time])

test('what the person says they will do, with its day, in three ways of writing', () => {
  assert.deepEqual(read("Write the letter to the client. I'll send the drawing Monday."), [['Send the drawing', '2026-12-28', null]])
  assert.deepEqual(read('I will call the contractor tomorrow at 4 pm and you prepare the list.'), [['Call the contractor and you prepare the list', '2026-12-23', '16:00']])
  assert.deepEqual(read('i’m going to visit the site on 5 January 2027'), [['Visit the site', '2027-01-05', null]])
  assert.deepEqual(read('I have to submit the form by Friday').map((x) => x[1]), ['2026-12-25'])
  for (const s of ['main kal drawing bhej dunga', 'Main kal tak quote bhejunga', 'kal client ko call karungi', 'मैं कल ड्रॉइंग भेज दूँगा।', 'मैं कल साइट देखूंगी']) assert.deepEqual(read(s), [[s, '2026-12-23', null]], s)
  assert.equal(read("I'll send A tomorrow. I'll call B on Friday.\nMain kal C bhej dunga").length, 3)
})

test('what is no promise of theirs, or names no clear day, gives nothing', () => {
  for (const s of [
    'Send the drawing on Monday.', "I'll send the drawing.", "I won't send the drawing Monday.", "If they agree, I'll send it Monday.", "Shall I send it Monday or I'll send it Friday?", 'Ravi said I will send it on Monday', '"I will send it on Monday" is what the mail says', 'He will send it on Monday.',
    "I'll be in Pune on Monday.", "I'll think about it tomorrow.", "I'll send it on Monday or Tuesday.", "I'll send it by Tuesday.", 'main kal nahi bhej dunga', 'अगर वे मानें तो मैं कल भेज दूँगा', 'क्या मैं कल भेज दूँगा?', 'agar time mila to kal bhej dunga', '', 'x'.repeat(9000),
  ]) assert.deepEqual(read(s), [], s)
})

test('a request with a date, an amount or a number of its own is not one for every week', () => {
  for (const s of ['Make the site report', 'Make the Friday report', 'शुक्रवार की रिपोर्ट बनाओ', 'Remind them tomorrow', 'Compare the rates for Lotus House']) assert.equal(onlyOnce(s, AT), false, s)
  for (const s of ['Make the report for 12 January 2027', 'Write a bill over Rs 50,000', 'Look up Q-184', 'Call 98200 11223', 'Send it to a@example.com']) assert.equal(onlyOnce(s, AT), true, s)
})

test('three different weeks on the same weekday are a habit; three times in one day, or on other days, are not', () => {
  const at = (...days: string[]) => habit(days.map((d) => ({ createdAt: new Date(d) })))
  assert.deepEqual(at('2026-12-18T04:10:00Z', '2026-12-11T04:40:00Z', '2026-12-04T03:55:00Z'), { weekday: 5, time: '09:30' })
  assert.equal(at('2026-12-18T04:10:00Z', '2026-12-18T05:10:00Z', '2026-12-18T06:10:00Z', '2026-12-11T04:10:00Z'), null)
  assert.equal(at('2026-12-18T04:10:00Z', '2026-12-10T04:10:00Z', '2026-12-04T04:10:00Z'), null)
  // Half past six in the evening UTC on a Thursday is Friday in India.
  assert.deepEqual(at('2026-12-17T18:45:00Z', '2026-12-10T18:50:00Z', '2026-12-03T18:40:00Z'), { weekday: 5, time: '00:00' })
  assert.equal(at(), null)
})

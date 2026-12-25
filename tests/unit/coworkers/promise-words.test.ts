// When must a thing be finished, and how long before does the bell ring?
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isDeadline } from '../../../lib/coworkers/promise-words'
import { hoursBefore } from '../../../lib/coworkers/reminders'

test('a promise or a last time is a deadline; "remind me at 5" and a meeting are not', () => {
  for (const s of ["I'll send the drawing by Friday 5 pm", 'I will send Ravi the drawings on Friday at 4 pm', 'Submit the bid before 3 pm on 5 January', 'Bids by 20 January 2027, 15:00', 'Remind me to send the drawing by 5 pm', 'main kal 5 baje tak drawing bhej dunga', 'मैं कल शाम 5 बजे तक भेज दूँगा', 'kal 5 baje tak bhejna hai, yaad dilana', 'Send it at the latest at 5 pm']) assert.equal(isDeadline(s), true, s)
  for (const s of ['Remind me at 5 pm', 'Remind me tomorrow by 5 pm', 'remind me on Friday at 5 pm to send it by Monday', 'I will call Ravi tomorrow at 4 pm', 'Site visit on 12.01.2027 at 11:00 am', "I'll send the drawing by Friday", 'kal 5 baje yaad dilana', 'कल 5 बजे याद दिलाना', 'Meet to look at the latest drawing at 5 pm']) assert.equal(isDeadline(s), false, s)
})

test('hours before, between 9 and 7; for a morning the evening before, also over a year’s end', () => {
  const at = (x: string) => hoursBefore(new Date(`${x}:00+05:30`)).toISOString()
  const is = (x: string) => new Date(`${x}:00+05:30`).toISOString()
  for (const [due, rings] of [['2026-12-25T17:00', '2026-12-25T13:00'], ['2026-12-25T13:00', '2026-12-25T09:00'], ['2026-12-25T12:59', '2026-12-24T18:00'], ['2026-12-25T09:30', '2026-12-24T18:00'], ['2026-12-25T23:59', '2026-12-25T19:00'], ['2027-01-01T09:30', '2026-12-31T18:00'], ['2027-03-01T00:30', '2027-02-28T18:00']] as const) assert.equal(at(due), is(rings), due)
})

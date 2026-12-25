// A time named in an email, held against the calendar: only what is to come and is clear, never a last day, never the
// meeting that stands there already.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { clashLines, timesNamed, type Booked } from '../../../lib/coworkers/mail-clash'
import type { Sortable } from '../../../lib/coworkers/mail-sort'

const INDIA = 'Asia/Kolkata'
/** Friday 25 December 2026, 9:00 in India. */
const NOW = Date.parse('2026-12-25T03:30:00Z')
const mail = (text: string, o: Partial<Sortable> = {}): Sortable => ({ id: 'm', from: { name: 'Ravi Rao', address: 'ravi@build.example' }, sentTo: 'directly', subject: 'Slab', at: new Date(NOW - 3_600_000), text, files: [], seen: 'whole', bulk: false, calendarYes: false, named: false, known: true, answered: false, ...o })
const times = (text: string): string[] => timesNamed(mail(text), NOW, INDIA).map((t) => new Date(t.at + 5.5 * 3_600_000).toISOString().slice(0, 16))
const at = (day: string, h: string): number => Date.parse(`${day}T${h}:00+05:30`)
const VISIT: Booked = { title: 'Site visit', from: at('2026-12-29', '10:30'), to: at('2026-12-29', '12:00'), guests: [] }
const line = (text: string, events: Booked[] = [VISIT], o: Partial<Sortable> = {}): string[] => { const m = mail(text, o); return clashLines([{ mail: m, times: timesNamed(m, NOW, INDIA) }], events, INDIA) }

test('days and times that mean a meeting are read, in English, Hindi and mixed text', () => {
  for (const s of ['Can we meet on Tuesday at 11?', 'Let us meet Tuesday 11.', 'Meeting on 29 December, 11:00 am at our office.', 'Mangalwar ko 11 baje milte hain.', 'मंगलवार को 11 बजे मिलते हैं।', 'The call is on Tuesday at 11 am.']) assert.deepEqual(times(s), ['2026-12-29T11:00'], s)
  // Across the end of the year.
  assert.deepEqual(times('Shall we meet on 4 January at 15:00?'), ['2027-01-04T15:00'])
})

test('no meeting: a last day, a number, something called off, something over, a day that can be two', () => {
  for (const s of ['Please send the drawings by Tuesday 11 am.', 'On Tuesday we send 11 drawings.', 'The offer is valid until 29 December, 17:00.', 'The meeting on Tuesday at 11 is cancelled.', 'I cannot come on Tuesday at 11.', 'Tuesday 11 baje nahi ho payega.', 'We met on Tuesday at 11 am.', 'Bids close on 29 December at 15:00.', 'See you soon.', 'Let us meet at 11.', 'Meet on Friday at 11?', '> Can we meet on Tuesday at 11?']) assert.deepEqual(times(s), [], s)
})

test('one line with both quotes, the day and the hours', () => {
  assert.deepEqual(line('Dear Asha,\nCan we meet on Tuesday at 11? Bring the file.'), ['Ravi Rao writes "Can we meet on Tuesday at 11?", but you have "Site visit" then: Tuesday 29 December 2026, 10:30 to 12:00.'])
})

test('over already, or more than 60 days ahead: not read', () => {
  assert.deepEqual(times('Can we meet today at 8:00?'), [], 'an hour ago')
  assert.deepEqual(times('Can we meet today at 15:00?'), ['2026-12-25T15:00'])
  assert.deepEqual(times('Can we meet on 20 February 2027 at 11:00?'), ['2027-02-20T11:00'])
  assert.deepEqual(times('Can we meet on 28 March 2027 at 11:00?'), [])
})

test('free then, just before or just after: no line', () => {
  for (const h of ['9', '12 noon']) assert.deepEqual(line(`Can we meet on Tuesday at ${h}?`), [], h)
  assert.deepEqual(line('Can we meet on Tuesday at 10?'), [], 'half an hour before it begins')
  assert.equal(line('Can we meet on Tuesday at 10:15?').length, 1)
  assert.deepEqual(line('Can we meet on Wednesday at 11?'), [])
})

test('the meeting itself, booked already, is no clash', () => {
  const booked = (o: Partial<Booked>): Booked[] => [{ title: 'Meeting', from: at('2026-12-29', '11:00'), to: at('2026-12-29', '12:00'), guests: [], ...o }]
  assert.deepEqual(line('Can we meet on Tuesday at 11?', booked({ guests: ['ravi@build.example'] })), [])
  assert.deepEqual(line('Can we meet on Tuesday at 11?', booked({ title: 'Ravi, drawings' })), [])
  assert.deepEqual(line('Can we meet on Tuesday at 11 about Q-184?', booked({ title: 'Q-184 rates' })), [])
  assert.equal(line('Can we meet on Tuesday at 11:30?', booked({ guests: ['ravi@build.example'] })).length, 1, 'another hour than the booked one')
  assert.equal(line('Can we meet on Tuesday at 11?', booked({ title: 'Dentist' })).length, 1, 'something else at the same hour')
})

test('one line for one email, and long texts are cut', () => {
  assert.equal(line('Can we meet on Tuesday at 11? Or on Tuesday at 11:15?').length, 1)
  assert.ok(line(`Can we meet on Tuesday at 11 ${'about the plan and '.repeat(15)}more?`)[0]!.length < 420)
})

test('an old email that says today means a time that is over', () => {
  const said = mail('Can we meet today at 5 pm?')
  assert.equal(timesNamed(said, NOW, INDIA).length, 1)
  assert.deepEqual(timesNamed(said, NOW + 9 * 3_600_000, INDIA), [])
})

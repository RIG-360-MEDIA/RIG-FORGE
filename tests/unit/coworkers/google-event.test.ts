import assert from 'node:assert/strict'
import { test } from 'node:test'

import { changedEvent, eventNow, leftAs } from '../../../lib/coworkers/google-event'

test('an event is read as Google keeps it; the person themselves is no guest', () => {
  assert.deepEqual(eventNow({
    summary: 'Site visit', location: 'Gate 2', description: 'Bring boots', status: 'confirmed', start: { dateTime: '2027-01-15T11:00:00+05:30' }, end: { dateTime: '2027-01-15T12:00:00+05:30' },
    attendees: [{ email: 'asha@studio.example', self: true }, { email: 'ravi@build.example' }, { email: null }],
  }), { title: 'Site visit', start: '2027-01-15T11:00:00+05:30', end: '2027-01-15T12:00:00+05:30', guests: ['ravi@build.example'], cancelled: false, place: 'Gate 2', notes: 'Bring boots', more: false })
})

test('nothing in it, a whole day, cancelled, one that repeats or holds a file', () => {
  assert.deepEqual(eventNow({}), { title: '(untitled)', start: '', end: '', guests: [], cancelled: false, place: '', notes: '', more: false })
  assert.equal(eventNow({ start: { date: '2027-01-15' } }).start, '2027-01-15')
  assert.deepEqual([eventNow({ status: 'cancelled' }).cancelled, eventNow({ recurrence: ['RRULE:FREQ=WEEKLY'] }).more, eventNow({ attachments: [{}] }).more], [true, true, true])
})

test('what was left is compared part by part; nothing somebody wrote is repeated, and what cannot be compared counts as changed', () => {
  const e = eventNow({ summary: 'Site visit', description: 'Bring boots', start: { dateTime: '2027-01-15T11:00:00+05:30' }, end: { dateTime: '2027-01-15T12:00:00+05:30' } })
  const still = JSON.parse(JSON.stringify(leftAs(e))) as unknown
  assert.equal(changedEvent(still, e), null)
  assert.equal(changedEvent(still, { ...e, start: '2027-01-15T05:30:00Z' }), null)
  assert.equal(changedEvent(still, { ...e, title: 'Secret', notes: 'Secret' }), 'not the same any more: the title, the notes.')
  assert.ok(!JSON.stringify(still).includes('boots'))
  for (const odd of [null, 'x', {}]) assert.match(changedEvent(odd, e) ?? '', /^not the same any more: the title, /)
})

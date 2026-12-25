// Days and times in the person's own zone, also where clocks change, and where the machine does not know the zone.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { atIn, dayInWords, goodZone, inZone, isoIn, plusDays, weekdayOf } from '../../../lib/coworkers/zones'

test('there and back: every hour of a year is the same moment again, in four zones', () => {
  for (const zone of ['Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'America/New_York']) {
    for (let ms = Date.parse('2027-01-01T00:00:00Z'); ms < Date.parse('2028-01-01T00:00:00Z'); ms += 7 * 3_600_000) {
      const l = inZone(ms, zone)
      const back = atIn(l.date, l.time, zone)
      // The one hour that comes twice in autumn may be the earlier of the two.
      if (back !== ms) assert.deepEqual([inZone(back, zone), ms - back], [l, 3_600_000], `${zone} ${new Date(ms).toISOString()}`)
      assert.equal(Date.parse(isoIn(ms, zone)), ms)
    }
  }
})

test('India, near midnight, and an hour that does not exist', () => {
  assert.deepEqual(inZone(Date.parse('2027-01-14T18:29:00Z'), 'Asia/Kolkata'), { date: '2027-01-14', time: '23:59', weekday: 4 })
  assert.deepEqual(inZone(Date.parse('2027-01-14T18:30:00Z'), 'Asia/Kolkata'), { date: '2027-01-15', time: '00:00', weekday: 5 })
  assert.equal(isoIn(atIn('2027-01-15', '11:00', 'Asia/Kolkata'), 'Asia/Kolkata'), '2027-01-15T11:00:00+05:30')
  assert.equal(isoIn(atIn('2027-03-14', '02:30', 'America/New_York'), 'America/New_York'), '2027-03-14T03:30:00-04:00')
  assert.equal(isoIn(atIn('2027-07-01', '09:00', 'America/New_York'), 'America/New_York'), '2027-07-01T09:00:00-04:00')
})

test('plain sums with days; an unknown zone counts as India', () => {
  assert.deepEqual([plusDays('2027-02-28', 1), plusDays('2028-02-28', 1), plusDays('2027-01-01', -1)], ['2027-03-01', '2028-02-29', '2026-12-31'])
  assert.deepEqual([weekdayOf('2027-01-17'), weekdayOf('2027-01-18')], [7, 1])
  assert.equal(dayInWords('2027-01-05'), 'Tuesday 5 January 2027')
  assert.deepEqual([goodZone(''), goodZone('Mars/Base'), goodZone(null), goodZone('Asia/Dubai')], ['Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Dubai'])
})

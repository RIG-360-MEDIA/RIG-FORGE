// "Tomorrow", "next Monday 11", "kal shaam 5 baje": days and times in the person's own zone, in English, Hindi and Hindi
// with English letters. Where the words can mean two days, that is said and nothing is guessed.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { whenInWords, whenIso, whenSaid } from '../../../lib/coworkers/day-words'

/** Wednesday 13 January 2027, 10:00 in India. */
const NOW = Date.parse('2027-01-13T04:30:00Z')
const IN = 'Asia/Kolkata'
/** "2027-01-14 11:00", with "?" when it is not sure, and the other day it may be. */
const at = (words: string, now = NOW, zone = IN): string => { const w = whenSaid(words, now, zone); return w.ok ? `${w.date}${w.time ? ` ${w.time}` : ''}${w.sure ? '' : ' ?'}${w.other ? ` or ${w.other}` : ''}` : w.why }
const all = (list: ReadonlyArray<readonly [string, string]>, now = NOW, zone = IN): void => { for (const [words, want] of list) assert.equal(at(words, now, zone), want, words) }

test('plain days in three ways of writing', () => {
  all([
    ['tomorrow', '2027-01-14'], ['Tomorrow at 11 am', '2027-01-14 11:00'], ['kal', '2027-01-14'], ['कल सुबह १० बजे', '2027-01-14 10:00'], ['kal shaam 5 baje', '2027-01-14 17:00'], ['aaj raat 9 baje', '2027-01-13 21:00'], ['tomorrow at 8 in the evening', '2027-01-14 20:00'], ['kal shaam 7 baje', '2027-01-14 19:00'], ['आज शाम 6 बजे', '2027-01-13 18:00'],
    ['day after tomorrow', '2027-01-15'], ['परसों', '2027-01-15'], ['parso dopahar 2 baje', '2027-01-15 14:00'], ['today 4 pm', '2027-01-13 16:00'], ['tonight at 9', '2027-01-13 21:00'],
    ['Friday', '2027-01-15'], ['शुक्रवार', '2027-01-15'], ['shukravar', '2027-01-15'], ['by Thursday', '2027-01-14'], ['this Friday', '2027-01-15'], ['is shukrawar', '2027-01-15'], ['coming Monday', '2027-01-18'], ['aane wale somvar', '2027-01-18'],
    ['on 22 January', '2027-01-22'], ['January 22, 3 pm', '2027-01-22 15:00'], ['22nd of Jan 2028', '2028-01-22'], ['22 जनवरी को 11:30 बजे', '2027-01-22 11:30'], ['5 farvari', '2027-02-05'], ['22/1', '2027-01-22'], ['22.01.2027', '2027-01-22'], ['2027-01-22 15:30', '2027-01-22 15:30'], ['the 22nd', '2027-01-22'], ['5 तारीख', '2027-02-05'], ['20 tareekh ko', '2027-01-20'],
    ['in 3 days', '2027-01-16'], ['3 din baad', '2027-01-16'], ['तीन दिन बाद', '2027-01-16'], ['in two weeks', '2027-01-27'], ['do hafte baad', '2027-01-27'], ['end of the month', '2027-01-31'], ['महीने के अंत तक', '2027-01-31'],
    ['in 2 hours', '2027-01-13 12:00'], ['aadhe ghante mein', '2027-01-13 10:30'], ['30 मिनट में', '2027-01-13 10:30'],
  ])
})

test('"next" is only sure when both ways of reading it give the same day', () => {
  all([['next Monday 11', '2027-01-18 11:00'], ['next Monday at 11 am', '2027-01-18 11:00'], ['agle somvar', '2027-01-18'], ['अगले सोमवार सुबह 11 बजे', '2027-01-18 11:00'], ['next Friday', '2027-01-22 ? or 2027-01-15'], ['agle shukravar', '2027-01-22 ? or 2027-01-15'], ['Friday next week', '2027-01-22'], ['agle hafte shukravar', '2027-01-22'], ['अगले हफ्ते शुक्रवार', '2027-01-22']])
  const monday = Date.parse('2027-01-18T04:30:00Z')
  all([['next Monday', '2027-01-25'], ['Monday', '2027-01-25 ? or 2027-01-18'], ['next Tuesday', '2027-01-26 ? or 2027-01-19'], ['this Sunday', '2027-01-24']], monday)
  const sunday = Date.parse('2027-01-17T04:30:00Z')
  all([['next Monday', '2027-01-18 ? or 2027-01-25'], ['Monday', '2027-01-18'], ['this Friday', '2027-01-22 ?']], sunday)
})

test('hours without am or pm are read as in an office, and it is said when a guess was made', () => {
  all([['tomorrow 11', '2027-01-14 11:00'], ['tomorrow at 9', '2027-01-14 09:00'], ['tomorrow at 3', '2027-01-14 15:00'], ['tomorrow at 7', '2027-01-14 07:00 ?'], ['tomorrow 15:00', '2027-01-14 15:00'], ['tomorrow 09:30', '2027-01-14 09:30'], ['tomorrow 4.30', '2027-01-14 16:30'], ['tomorrow 04:30', '2027-01-14 04:30'], ['tomorrow noon', '2027-01-14 12:00'], ['tomorrow midnight', '2027-01-14 00:00 ?'], ['kal raat 12 baje', '2027-01-14 00:00 ?'], ['tomorrow evening', '2027-01-14'], ['tomorrow 12 pm', '2027-01-14 12:00'], ['tomorrow 12 am', '2027-01-14 00:00']])
  const w = whenSaid('tomorrow at 3', NOW, IN)
  assert.deepEqual(w.ok && w.notes, ['3 was taken as 3 in the afternoon'])
})

test('half and quarter hours as people say them in Hindi', () => {
  all([['kal saadhe 10 baje', '2027-01-14 10:30'], ['कल साढ़े पांच बजे', '2027-01-14 17:30'], ['kal sava 5', '2027-01-14 17:15'], ['kal paune paanch baje', '2027-01-14 16:45'], ['kal dedh baje', '2027-01-14 13:30'], ['कल ढाई बजे', '2027-01-14 14:30'], ['tomorrow half past 4', '2027-01-14 16:30'], ['tomorrow quarter to 11', '2027-01-14 10:45'], ['kal subah paune 9 baje', '2027-01-14 08:45']])
})

test('a slip is seen: weekday and number do not fit, the day has passed, the day does not exist', () => {
  all([['Friday 16 January', '2027-01-16 ? or 2027-01-15'], ['Friday 15 January', '2027-01-15'], ['10 January', '2028-01-10 ? or 2027-01-10'], ['today 9 am', '2027-01-13 09:00 ?'], ['yesterday', '2027-01-12 ?'], ['kal meeting hui thi', '2027-01-12 ?'], ['31 February', 'no-such-day'], ['2027-02-30', 'no-such-day'], ['29 Feb', '2028-02-29'], ['tomorrow 25:00', 'no-such-day'], ['tomorrow 13 pm', 'no-such-day'], ['1/15', '2027-01-15']])
  const w = whenSaid('Friday 16 January', NOW, IN)
  assert.deepEqual(w.ok && w.notes, ['16 January 2027 is a Saturday'])
})

test('a number after a weekday: an hour, or the day of the month', () => {
  all([['Friday 15', '2027-01-15'], ['Friday 22', '2027-01-22'], ['Friday 23', 'no-such-day'], ['Friday 11', '2027-01-15 11:00'], ['Friday at 11', '2027-01-15 11:00']])
  const early = Date.parse('2027-01-06T04:30:00Z')
  all([['Monday 11', '2027-01-11 11:00 ?'], ['Monday 11 am', '2027-01-11 11:00'], ['Monday 11 January', '2027-01-11']], early)
})

test('no day, only a week, or two days: no guess', () => {
  all([['soon', 'no-day-found'], ['', 'no-day-found'], ['next week', 'which-day'], ['agle hafte', 'which-day'], ['next month', 'which-day'], ['on the weekend', 'which-day'], ['Friday or Monday', 'two-days'], ['tomorrow or 20 January', 'two-days'], ['at 4 pm', '2027-01-13 16:00 ? or 2027-01-14'], ['at 9 am', '2027-01-14 09:00 ?']])
})

test('words that only look like a day are none', () => {
  all([['monitor the site', 'no-day-found'], ['summary', 'no-day-found'], ['the sun house', '2027-01-17'], ['decide', 'no-day-found'], ['marble', 'no-day-found'], ['calculate', 'no-day-found'], ['kalyan', 'no-day-found']])
})

test('the day is that of the person’s zone, also around midnight and where clocks change', () => {
  const late = Date.parse('2027-01-13T19:00:00Z')
  assert.deepEqual([at('tomorrow', late, IN), at('tomorrow', late, 'Europe/London')], ['2027-01-15', '2027-01-14'])
  assert.equal(whenIso({ date: '2027-01-18', time: '11:00' }, IN), '2027-01-18T11:00:00+05:30')
  const before = Date.parse('2027-03-27T12:00:00Z')
  const w = whenSaid('tomorrow 11 am', before, 'Europe/London')
  assert.equal(w.ok && whenIso({ date: w.date, time: w.time! }, 'Europe/London'), '2027-03-28T11:00:00+01:00')
  assert.equal(whenInWords({ date: '2027-01-18', time: '11:00' }), 'Monday 18 January 2027, 11:00')
})

test('each day of two years: "tomorrow", every weekday and every date come out right', () => {
  const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  for (let i = 0; i < 730; i++) {
    const now = NOW + i * 86_400_000
    const day = (n: number): string => new Date(now + 19_800_000 + n * 86_400_000).toISOString().slice(0, 10)
    assert.equal(at('tomorrow', now), day(1))
    names.forEach((n, k) => {
      const w = whenSaid(n, now, IN)
      assert.ok(w.ok)
      const ahead = (Date.parse(w.date) - Date.parse(day(0))) / 86_400_000
      assert.ok(ahead >= 1 && ahead <= 7 && (new Date(w.date).getUTCDay() + 6) % 7 === k, `${n} on ${day(0)}: ${w.date}`)
    })
    const [y, m, d] = day(20).split('-').map(Number) as [number, number, number]
    assert.equal(at(`${d}/${m}/${y}`, now), day(20))
  }
})

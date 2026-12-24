import assert from 'node:assert/strict'
import { test } from 'node:test'

import { holdsSecret } from '../../../lib/coworkers/notes'
import { nextTime, ruleInWords, ruleSchema, type Rule } from '../../../lib/coworkers/when'

const india = (d: Date | null): string | null => d && new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ')
const next = (r: Rule, after: string): string | null => india(nextTime(r, new Date(`${after}:00+05:30`)))

test('the next time, in Indian time', () => {
  const cases: Array<[Rule, string, string | null]> = [
    [{ every: 'day', time: '09:00' }, '2026-12-22T08:59', '2026-12-22 09:00'],
    [{ every: 'day', time: '09:00' }, '2026-12-22T09:00', '2026-12-23 09:00'],
    // Early morning in India is still the day before in London.
    [{ every: 'day', time: '01:00' }, '2026-12-31T23:59', '2027-01-01 01:00'],
    [{ every: 'week', days: [1], time: '09:00' }, '2026-12-22T10:00', '2026-12-28 09:00'],
    [{ every: 'week', days: [1, 2], time: '09:00' }, '2026-12-22T08:00', '2026-12-22 09:00'],
    [{ every: 'week', days: [7], time: '00:00' }, '2026-12-22T08:00', '2026-12-27 00:00'],
    [{ every: 'month', date: 31, time: '18:30' }, '2027-02-01T00:00', '2027-02-28 18:30'],
    [{ every: 'month', date: 31, time: '18:30' }, '2028-02-01T00:00', '2028-02-29 18:30'],
    [{ every: 'month', date: 1, time: '09:00' }, '2026-12-01T09:00', '2027-01-01 09:00'],
    [{ every: 'once', on: '2027-01-05', time: '09:00' }, '2026-12-22T00:00', '2027-01-05 09:00'],
    [{ every: 'once', on: '2026-12-22', time: '09:00' }, '2026-12-22T09:00', null],
  ]
  for (const [r, after, want] of cases) assert.equal(next(r, after), want, `${JSON.stringify(r)} after ${after}`)
})

test('every second week, counted from the week it began in, over a new year too', () => {
  const rule: Rule = { every: 'week', days: [2, 4], time: '09:00', weeks: 2, from: '2026-12-24' }
  const got: string[] = []
  for (let at = '2026-12-22T10:00'; got.length < 6;) { const t = next(rule, at)!; got.push(t); at = t.replace(' ', 'T') }
  assert.deepEqual(got.map((t) => t.slice(0, 10)), ['2026-12-24', '2027-01-05', '2027-01-07', '2027-01-19', '2027-01-21', '2027-02-02'])
  assert.equal(next({ ...rule, from: '2027-01-14' }, '2026-12-22T10:00'), '2026-12-29 09:00', 'a day later on counts back too')
  assert.equal(ruleInWords(rule), 'Every second week on Tuesday and Thursday at 9 am')
  assert.equal(ruleSchema.safeParse({ every: 'week', days: [1], time: '09:00', weeks: 3 }).success, false)
  assert.equal(ruleSchema.safeParse({ every: 'happening' }).success, false, 'a coworker cannot set this')
})

test('every third month, the second Tuesday, the last working day: over the end of a year and in short months', () => {
  const run = (r: Rule, after: string, many: number): string[] => { const out: string[] = []; for (let at = after; out.length < many;) { const t = next(r, at)!; out.push(t.slice(0, 10)); at = t.replace(' ', 'T') } return out }
  const T_ = { every: 'month', time: '09:00' } as const
  assert.deepEqual(run({ ...T_, date: 31, months: 3, from: '2026-11-30' }, '2026-12-01T00:00', 5), ['2027-02-28', '2027-05-31', '2027-08-31', '2027-11-30', '2028-02-29'])
  assert.deepEqual(run({ ...T_, date: 1, months: 12, from: '2026-04-01' }, '2026-12-22T00:00', 2), ['2027-04-01', '2028-04-01'])
  assert.deepEqual(run({ ...T_, date: 5, months: 5, from: '2027-01-05' }, '2026-10-06T00:00', 3), ['2027-01-05', '2027-06-05', '2027-11-05'], 'counted from a month that is still to come')
  assert.deepEqual(run({ ...T_, nth: 'last', day: 'working' }, '2026-12-22T00:00', 6), ['2026-12-31', '2027-01-29', '2027-02-26', '2027-03-31', '2027-04-30', '2027-05-31'])
  assert.deepEqual(run({ ...T_, nth: 1, day: 'working' }, '2026-12-22T00:00', 3), ['2027-01-01', '2027-02-01', '2027-03-01'])
  assert.deepEqual(run({ ...T_, nth: 3, day: 'working' }, '2027-04-30T10:00', 2), ['2027-05-05', '2027-06-03'], 'a weekend in between is not counted')
  assert.deepEqual(run({ ...T_, nth: 2, day: 2 }, '2026-12-22T00:00', 3), ['2027-01-12', '2027-02-09', '2027-03-09'])
  assert.deepEqual(run({ ...T_, nth: 'last', day: 7 }, '2027-01-31T08:00', 3), ['2027-01-31', '2027-02-28', '2027-03-28'])
  assert.deepEqual(run({ ...T_, nth: 4, day: 5, months: 6, from: '2026-12-25' }, '2026-12-25T09:00', 2), ['2027-06-25', '2027-12-24'])
  assert.equal(next({ every: 'month', time: '01:00', nth: 1, day: 5 }, '2026-12-31T23:59'), '2027-01-01 01:00', 'early in the morning in India it is the day before in London')
  // The same thing worked out the slow way, for ten years.
  for (const day of [1, 2, 3, 4, 5, 6, 7] as const) for (const nth of [1, 2, 3, 4, 'last'] as const) {
    let at = '2026-12-31T23:00'
    for (let m = 0; m < 120; m++) {
      const [y, mo] = [2027 + Math.floor(m / 12), m % 12]
      const all = Array.from({ length: new Date(Date.UTC(y, mo + 1, 0)).getUTCDate() }, (_, i) => new Date(Date.UTC(y, mo, i + 1))).filter((d) => ((d.getUTCDay() + 6) % 7) + 1 === day)
      const got = next({ ...T_, nth, day }, at)!
      assert.equal(got.slice(0, 10), (nth === 'last' ? all.at(-1) : all[nth - 1])!.toISOString().slice(0, 10), `${nth} ${day}`)
      at = got.replace(' ', 'T')
    }
  }
})

test('the new times read well, and halves of them are refused', () => {
  const words: Array<[Rule, string]> = [
    [{ every: 'month', nth: 2, day: 2, time: '09:00' }, 'On the second Tuesday of every month at 9 am'], [{ every: 'month', nth: 'last', day: 'working', time: '17:00' }, 'On the last working day (Monday to Friday) of every month at 5 pm'],
    [{ every: 'month', date: 5, months: 3, from: '2027-01-05', time: '09:00' }, 'On day 5, every 3 months at 9 am, counted from January'], [{ every: 'month', date: 1, months: 12, from: '2026-04-01', time: '09:00' }, 'On day 1 of April, every year at 9 am'],
    [{ every: 'month', date: 31, time: '09:00' }, 'On day 31 of every month at 9 am'],
  ]
  for (const [r, want] of words) { assert.equal(ruleInWords(r), want); assert.ok(ruleSchema.safeParse(r).success) }
  for (const bad of [{}, { nth: 2 }, { day: 2 }, { date: 5, nth: 2, day: 2 }, { date: 5, day: 2 }, { nth: 5, day: 1 }, { nth: 1, day: 0 }, { nth: 1, day: 'holiday' }, { date: 5, months: 3 }, { date: 5, from: '2027-01-05' }, { date: 5, months: 1, from: '2027-01-05' }, { date: 5, months: 13, from: '2027-01-05' }]) assert.equal(ruleSchema.safeParse({ every: 'month', time: '09:00', ...bad }).success, false, JSON.stringify(bad))
})

test('for four years of days: always later, always the right clock time and weekday, never one skipped', () => {
  const rule: Rule = { every: 'week', days: [1, 3, 5], time: '09:30' }
  let at = new Date('2026-12-22T00:00:00+05:30')
  let n = 0
  while (at.getTime() < Date.parse('2030-12-22T00:00:00+05:30')) {
    const t: Date = nextTime(rule, at)!
    assert.ok(t > at)
    assert.equal(india(t)!.slice(11), '09:30')
    assert.ok([1, 3, 5].includes(new Date(t.getTime() + 330 * 60_000).getUTCDay()))
    assert.ok(t.getTime() - at.getTime() <= 3 * 86_400_000 + 1)
    at = t
    n += 1
  }
  assert.equal(n, 627)
})

test('rules that make no sense are refused; good ones read well', () => {
  for (const bad of [{ every: 'day', time: '24:00' }, { every: 'day', time: '9:00' }, { every: 'week', days: [], time: '09:00' }, { every: 'week', days: [8], time: '09:00' }, { every: 'month', date: 0, time: '09:00' }, { every: 'once', on: '2027-02-30', time: '09:00' }, { every: 'minute', time: '09:00' }, { every: 'day', time: '09:00', extra: 1 }]) {
    assert.equal(ruleSchema.safeParse(bad).success, false, JSON.stringify(bad))
  }
  assert.equal(ruleInWords({ every: 'week', days: [5, 1, 3], time: '09:00' }), 'Every Monday, Wednesday and Friday at 9 am')
  assert.deepEqual([{ every: 'week', days: [5, 1, 2, 3, 4], time: '09:00' }, { every: 'week', days: [1], time: '00:05' }, { every: 'day', time: '12:00' }].map((r) => ruleInWords(r as Rule)), ['Every weekday at 9 am', 'Every Monday at 12:05 am', 'Every day at 12 pm'])
})

test('what is never remembered: keys, passwords, codes, card and id numbers; everyday facts are fine', () => {
  for (const bad of ['the password is Lotus123', 'Password: abc9', 'portal pwd=x1', 'my PIN 4821', 'OTP 482190', '1234 5678 9012', '4111-1111-1111-1111', 'ABCDE1234F', 'sk-abcdefghijklmnop', 'पासवर्ड है राम1']) assert.equal(holdsSecret(bad), true, bad)
  for (const good of ['Likes letters in 11 point', 'Office PIN code 560001', 'Site is 45 by 60 feet', 'Phone 98450 12345', 'Send drawings by the 5th', 'Fee was 12,50,000', 'Never keep passwords here']) assert.equal(holdsSecret(good), false, good)
})

// Days, times and repeats as people here say them. What is not said, or can mean two things, must stay open.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { proveDate, type Source } from '../../../lib/coworkers/say-proof'
import { readForm, type FormDraft } from '../../../lib/coworkers/say-form'
import { readDays, readLength, readTime } from '../../../lib/coworkers/say-when'

/** A Tuesday, 11:30 in India. */
const NOW = new Date('2026-12-22T06:00:00Z')

test('a day is read in English, Hindi and Hindi in English letters', () => {
  const cases: Array<[string, string[][]]> = [
    ['I will send it on Friday', [['2026-12-25']]], ['by Tuesday', [['2026-12-22', '2026-12-29']]], ['next Friday', [['2026-12-25', '2027-01-01']]], ['next Tuesday please', [['2026-12-29']]],
    ['shukravar tak bhej dunga', [['2026-12-25']]], ['शुक्रवार तक भेज दूँगा', [['2026-12-25']]], ['kal subah', [['2026-12-23']]], ['कल सुबह', [['2026-12-23']]], ['परसों', [['2026-12-24']]], ['day after tomorrow', [['2026-12-24']]],
    ['on 5 January', [['2027-01-05']]], ['January 5th, 2028', [['2028-01-05']]], ['5th of January 2028', [['2028-01-05']]], ['२८ दिसंबर को', [['2026-12-28']]], ['5/1/2027', [['2027-01-05']]], ['05.01.27', [['2027-01-05']]], ['2027-02-30', []], ['31 February', []],
    ['15 tarikh ko', [['2027-01-15']]], ['by the 28th', [['2026-12-28']]], ['in 3 days', [['2026-12-25']]], ['teen din mein', [['2026-12-25']]], ['2 दिन बाद', [['2026-12-24']]], ['end of the month', [['2026-12-31']]],
    ['Monday and Thursday', [['2026-12-28'], ['2026-12-24']]], ['next week', []], ['soon', []], ['3 drawings of 12 sheets', []], ['the monument', []], ['', []],
  ]
  for (const [said, want] of cases) assert.deepEqual(readDays(said, NOW).map((d) => d.days), want, said)
})

test('a time is read; without morning or evening it stays open', () => {
  const cases: Array<[string, string[] | null]> = [
    ['at 9 am', ['09:00']], ['at 9:30 pm', ['21:30']], ['subah 9 baje', ['09:00']], ['shaam 5 baje', ['17:00']], ['शाम ५ बजे', ['17:00']], ['raat 9 baje', ['21:00']], ['raat 12 baje', ['00:00']], ['dopahar 12 baje', ['12:00']], ['12 pm', ['12:00']], ['12 am', ['00:00']],
    ['17:30', ['17:30']], ['09:00', ['09:00']], ['at 9', ['09:00', '21:00']], ['9 baje', ['09:00', '21:00']], ['at 8:30 in the morning', ['08:30']], ['noon', ['12:00']], ['by 5 January', null], ['3 tenders', null], ['at 25:00', null], ['version 2.10.4', null], ['', null],
  ]
  for (const [said, want] of cases) assert.deepEqual(readTime(said)?.times ?? null, want, said)
})

const part = (f: FormDraft): unknown[] => [f.goal, f.rule, f.missing]
test('one sentence fills the form', () => {
  const cases: Array<[string, unknown[]]> = [
    ['Every Monday at 9 am look for new school tenders on the state portal', ['look for new school tenders on the state portal', { every: 'week', days: [1], time: '09:00' }, []]],
    ['Look at the RFI list every Monday and Thursday at 4:30 pm', ['Look at the RFI list', { every: 'week', days: [1, 4], time: '16:30' }, []]],
    ['har somvar subah 9 baje naye tender dhundo', ['naye tender dhundo', { every: 'week', days: [1], time: '09:00' }, []]],
    ['हर सोमवार सुबह 9 बजे नए टेंडर ढूँढो', ['नए टेंडर ढूँढो', { every: 'week', days: [1], time: '09:00' }, []]],
    ['roz shaam 6 baje late kaam ki list bana do', ['late kaam ki list bana do', { every: 'day', time: '18:00' }, []]],
    ['Every weekday at 08:30, tell me which tasks are late', ['tell me which tasks are late', { every: 'week', days: [1, 2, 3, 4, 5], time: '08:30' }, []]],
    ['from Monday to Friday at 8 am check the site photos', ['check the site photos', { every: 'week', days: [1, 2, 3, 4, 5], time: '08:00' }, []]],
    ['Every month on the 5th at 10 am prepare the fee reminders', ['prepare the fee reminders', { every: 'month', date: 5, time: '10:00' }, []]],
    ['On 5 January at 10 am remind me of the site visit', ['remind me of the site visit', { every: 'once', on: '2027-01-05', time: '10:00' }, []]],
    ['Every second Wednesday at 9 am write a report for the client', ['write a report for the client', { every: 'week', days: [3], time: '09:00', weeks: 2, from: '2026-12-23' }, []]],
  ]
  for (const [said, want] of cases) assert.deepEqual(part(readForm(said, NOW)), want, said)
})

test('every third month, a weekday or a working day of the month, a day of the year', () => {
  const at9 = { every: 'month', time: '09:00' }
  const cases: Array<[string, unknown[]]> = [
    ['Every 3 months on the 5th at 9 am check the insurance', ['check the insurance', { ...at9, date: 5, months: 3, from: '2027-01-05' }, []]],
    ['Every quarter on the 31st at 9 am write the tax list', ['write the tax list', { ...at9, date: 31, months: 3, from: '2026-12-31' }, []]],
    ['Every 3 months starting 10 February at 9 am look at the lift contract', ['look at the lift contract', { ...at9, date: 10, months: 3, from: '2027-02-10' }, []]],
    ['Every year on 1 April at 9 am renew the licence', ['renew the licence', { ...at9, date: 1, months: 12, from: '2027-04-01' }, []]],
    ['On the last working day of every month at 9 am collect the time sheets', ['collect the time sheets', { ...at9, nth: 'last', day: 'working' }, []]],
    ['On the second Tuesday of every month at 9 am write the site report', ['write the site report', { ...at9, nth: 2, day: 2 }, []]],
    ['Every last Friday of the month at 9 am send me the open bills', ['send me the open bills', { ...at9, nth: 'last', day: 5 }, []]],
    ['At the end of every month at 9 am count the drawings', ['count the drawings', { ...at9, date: 31 }, []]],
    ['har mahine ke pehle somvaar subah 9 baje bill ki list bana do', ['bill ki list bana do', { ...at9, nth: 1, day: 1 }, []]],
    ['har mahine ke aakhri kaam ke din subah 9 baje time sheet dekho', ['time sheet dekho', { ...at9, nth: 'last', day: 'working' }, []]],
    ['हर महीने के आख़िरी शुक्रवार सुबह 9 बजे बिल देखो', ['बिल देखो', { ...at9, nth: 'last', day: 5 }, []]],
    ['हर तीन महीने 5 तारीख सुबह ९ बजे बीमा देखो', ['बीमा देखो', { ...at9, date: 5, months: 3, from: '2027-01-05' }, []]],
    ['har saal 1 april subah 9 baje licence renew karo', ['licence renew karo', { ...at9, date: 1, months: 12, from: '2027-04-01' }, []]],
  ]
  for (const [said, want] of cases) assert.deepEqual(part(readForm(said, NOW)), want, said)
  for (const [said, missing] of [['Every quarter at 9 am write the tax list', ['date']], ['Every year at 9 am renew the licence', ['date']], ['Every year on the 5th at 9 am renew the licence', ['date']], ['On the second Tuesday at 9 am call the site office', ['date']]] as const) assert.deepEqual([readForm(said, NOW).rule, readForm(said, NOW).missing], [null, [...missing]], said)
})

test('what is missing is marked and never guessed', () => {
  const cases: Array<[string, string[], Partial<FormDraft>]> = [
    ['Every Monday look for new tenders', ['time'], { days: [1], time: null }], ['Look for new tenders at 9 am', ['when'], { time: '09:00' }], ['Every week at 9 am look for new tenders', ['days'], { every: 'week' }],
    ['monthly at 9 am write the report for the owner', ['date'], { every: 'month' }], ['every day at 9 look for new tenders', ['time'], { timeChoices: ['09:00', '21:00'] }], ['on Tuesday at 9 am call the site office', ['date'], { dayChoices: ['2026-12-22', '2026-12-29'] }],
    ['every hour look at my mail', ['when', 'time'], { tooOften: true }], ['every Monday at 9 am', ['goal'], {}], ['', ['goal', 'when', 'time'], {}],
  ]
  for (const [said, missing, has] of cases) {
    const f = readForm(said, NOW)
    assert.deepEqual(f.missing, missing, said)
    if (missing.some((m) => m !== 'goal')) assert.equal(f.rule, null, said)
    for (const [k, v] of Object.entries(has)) assert.deepEqual(f[k as keyof FormDraft], v, `${said}: ${k}`)
  }
})

test('until a day, until something is so, and "do not send" are taken over', () => {
  const day = readForm('Every day at 9 am until 31 January, look at the tender page', NOW)
  assert.deepEqual([day.goal, day.endsOn, day.doneWhen, day.missing], ['look at the tender page', '2027-01-31', null, []])
  const so = readForm('Watch this tender every day at 9 am until the tender has closed', NOW)
  assert.deepEqual([so.goal, so.endsOn, so.doneWhen], ['Watch this tender', null, 'the tender has closed'])
  const hindi = readForm('31 January tak roz subah 9 baje tender page dekho', NOW)
  assert.deepEqual([hindi.goal, hindi.endsOn, hindi.rule], ['tender page dekho', '2027-01-31', { every: 'day', time: '09:00' }])
  assert.equal(readForm('Every Friday at 3 pm write reminders but do not send them', NOW).mode, 'prepare')
  assert.equal(readForm('Every Friday at 3 pm write reminders', NOW).mode, null)
})

test('so many times, or for so many weeks: how long it goes on, and never how often', () => {
  const read = (s: string) => { const f = readForm(s, NOW); return [f.goal, f.times, f.endsOn, f.missing] }
  assert.deepEqual(read('Every Monday at 9 am look at the tender page, only 5 times'), ['look at the tender page', 5, null, []])
  assert.deepEqual(read('Send me the list every day at 8 am, three times in all.'), ['Send me the list.', 3, null, []])
  assert.deepEqual(read('Every day at 9 am look at the page for two weeks'), ['look at the page', null, '2027-01-04', []])
  assert.deepEqual(read('roz subah 9 baje tender page dekho, sirf 5 baar'), ['tender page dekho', 5, null, []])
  assert.deepEqual(read('अगले 10 दिन तक रोज सुबह 9 बजे टेंडर पेज देखो'), ['टेंडर पेज देखो', null, '2026-12-31', []])
  assert.deepEqual(read('हर सोमवार सुबह 9 बजे पेज देखो, केवल ५ बार').slice(1, 3), [5, null])
  for (const s of ['Every day at 9 am measure the beam 3 times and write it down', 'Every Monday at 9 am write how many people came 2 times a day', 'har din 9 baje din mein 3 baar dekho', 'Tomorrow at 9 am call only 2 times', 'Every 2 weeks on Monday at 9 am look at the page']) assert.deepEqual(read(s).slice(1, 3), [null, null], s)
  // Something for one day: "only 2 times" stays in the task, where it belongs.
  assert.deepEqual(read('Tomorrow at 9 am call the site office, only 2 times').slice(0, 3), ['call the site office, only 2 times', null, null])
  assert.equal(readLength('Look at the page'), null)
  assert.deepEqual([readForm('Every day at 9 am until 31 January look at the page, only 4 times', NOW)].map((f) => [f.times, f.endsOn]), [[4, '2027-01-31']])
})

test('a huge or strange sentence is read quickly and without a fault', () => {
  const from = Date.now()
  for (const s of ['every '.repeat(5000), '9:'.repeat(5000), 'हर '.repeat(3000), '\u0000\u202e every Monday', 'until '.repeat(3000), '(((((['.repeat(500)]) readForm(s, NOW)
  assert.ok(Date.now() - from < 4000, `${Date.now() - from} ms`)
})

test('a date counts only when the words stand there and name that day', () => {
  const talk: Source[] = [{ text: 'Please note: “I will send the drawings to Ravi on Friday at 4 pm”.', at: NOW, spoken: true }]
  const quote = 'I will send the drawings to Ravi on Friday at 4 pm'
  assert.deepEqual(proveDate({ on: '2026-12-25', time: '16:00', quote }, talk), { ok: true, time: '16:00', timeSaid: true })
  assert.deepEqual(proveDate({ on: '2026-12-25', time: null, quote: 'to Ravi on Friday' }, talk), { ok: true, time: '09:00', timeSaid: false })
  assert.deepEqual(proveDate({ on: '2026-12-26', time: null, quote }, talk), { ok: false, why: 'another-day' })
  assert.deepEqual(proveDate({ on: '2026-12-25', time: '09:00', quote }, talk), { ok: false, why: 'another-time' })
  assert.deepEqual(proveDate({ on: '2026-12-25', time: null, quote: 'I will send the plans on Friday' }, talk), { ok: false, why: 'words-not-found' })
  assert.deepEqual(proveDate({ on: '2026-12-25', time: null, quote: 'I will send the drawings' }, talk), { ok: false, why: 'no-day-in-the-words' })
  // In a paper "Friday" does not say which one.
  const paper: Source[] = [{ text: 'Bids are opened on Friday. Site visit: 12/01/2027 at 11:00 am.', at: NOW, spoken: false }]
  assert.deepEqual(proveDate({ on: '2026-12-25', time: null, quote: 'Bids are opened on Friday' }, paper), { ok: false, why: 'no-day-in-the-words' })
  assert.deepEqual(proveDate({ on: '2027-01-12', time: '11:00', quote: 'Site visit: 12/01/2027 at 11:00 am' }, paper), { ok: true, time: '11:00', timeSaid: true })
})

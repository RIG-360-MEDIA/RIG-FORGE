// What a note is about and where it may go, and the dates in what people say.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { datesIn, dayOf, spanOf } from '../../../lib/coworkers/memory-dates'
import { areaOf, goesOut, isDelicate, isRule } from '../../../lib/coworkers/memory-rules'

test('personal things are seen in English, Hindi and Hindi in English letters', () => {
  for (const t of ['Allergic to penicillin', 'Meri beti ka school 3 baje khatam hota hai', 'चाय बिना चीनी के', 'Salary is due on the 5th', 'pet ki bimaari hai', 'Lunch at 1, please no calls']) assert.equal(areaOf(t), 'personal', t)
  for (const t of ['Client wants GST on its own line', 'Chhat par waterproofing 2 baar', 'प्लॉट का मुँह पूरब की ओर है', 'Fire doors are 2 hour', 'Uses Arial 11 in letters', 'The medical block has 40 beds']) assert.equal(areaOf(t), 'work', t)
  assert.equal(areaOf('Ramesh, 98765 43210'), 'contact')
  assert.equal(isDelicate('Client’s family has three children'), false, 'part of a brief')
  assert.equal(isDelicate('Asha ki tankhwah 40 hazaar'), true)
})

test('a rule is something for every time', () => {
  for (const t of ['Always put GST on its own line', 'never write “Dear Sir”', 'hamesha A3 mein', 'kabhi mat likhna yeh', 'कभी भी नहीं भेजना', 'from now on use metric']) assert.equal(isRule(t), true, t)
  for (const t of ['Likes A3', 'Nevertheless good', 'kabhi kabhi aata hai', 'GST on its own line this time']) assert.equal(isRule(t), false, t)
})

test('a job whose result goes to people outside', () => {
  for (const t of ['Write a letter to the municipality', 'grahak ko chitthi likho', 'क्लाइंट को ईमेल भेजो', 'post for LinkedIn']) assert.equal(goesOut('w01', t), true, t)
  for (const t of ['Tidy my folder', 'Plan my week', 'kal ka kaam batao']) assert.equal(goesOut('w01', t), false, t)
  assert.equal(goesOut('w08', 'anything'), true, 'the one who writes emails')
})

// Wednesday, 23 December 2026, 10 in the morning in India.
const said = new Date('2026-12-23T04:30:00Z')
const day = (t: string): string => { const { dates, unclear } = datesIn(t, said); return dates.map((d) => (d.from === d.until ? d.from : `${d.from}..${d.until}`)).join(' ') + (unclear.length > 0 ? ` ?${unclear.join(',')}` : '') }

test('dates are counted from the day it was said', () => {
  assert.equal(day('Site visit tomorrow at 4'), '2026-12-24')
  assert.equal(day('kal meeting hogi'), '2026-12-24')
  assert.equal(day('kal meeting thi'), '2026-12-22')
  assert.equal(day('कल मीटिंग होगी'), '2026-12-24')
  assert.equal(day('कल ठेकेदार आया था'), '2026-12-22')
  assert.equal(day('parso drawing bhejenge'), '2026-12-25')
  assert.equal(day('परसों नक्शा भेजा था'), '2026-12-21')
  assert.equal(day('kal meeting'), ' ?kal', 'nothing tells, so no date')
  assert.equal(day('agle hafte site jaunga'), '2026-12-28..2027-01-03')
  assert.equal(day('last month the rate was lower'), '2026-11-01..2026-11-30')
  assert.equal(day('next Friday'), '2027-01-01')
  assert.equal(day('pichhle somvar ko mila'), '2026-12-14')
  assert.equal(day('15 tareekh ko dena hai'), '2027-01-15')
  assert.equal(day('15 तारीख को दिया था'), '2026-12-15')
  assert.equal(day('31 tareekh tak dena hai'), '2026-12-31')
  assert.equal(day('10 days ago; in 2 weeks'), '2026-12-13 2027-01-06')
  assert.equal(day('3 din baad milna'), '2026-12-26')
  assert.equal(day('Kalpana and kalimpong'), '', 'no part of another word')
  assert.equal(dayOf(new Date('2026-12-22T19:00:00Z')), '2026-12-23', 'after midnight in India')
})

test('the date is written behind its word, and how long a fact is true comes from the text', () => {
  assert.equal(datesIn('Site visit tomorrow at 4', said).text, 'Site visit tomorrow (24 Dec 2026) at 4')
  assert.deepEqual(spanOf('On leave until next Friday', said), { from: '2026-12-23', until: '2027-01-01' })
  assert.deepEqual(spanOf('agle mahine se rate badhega', said), { from: '2027-01-01', until: null })
  assert.deepEqual(spanOf('Site visit tomorrow', said), { from: '2026-12-23', until: '2026-12-24' })
  assert.deepEqual(spanOf('Client wants a courtyard', said), { from: '2026-12-23', until: null })
  assert.deepEqual(spanOf('31 tareekh tak chhutti par hai', said), { from: '2026-12-23', until: '2026-12-31' })
})

test('a date that is written out ends a fact too; without a year it is the next one', () => {
  for (const [text, until] of [
    ['Steel rate is fixed until 31 March 2027', '2027-03-31'], ['Steel rate is fixed till 31st March', '2027-03-31'], ['Rate valid up to 05/01/2027', '2027-01-05'], ['Meeting on 6 Jan about the lifts', '2027-01-06'],
    ['31 मार्च तक रेट पक्का है', '2027-03-31'], ['15 janvari tak chhutti par hai', '2027-01-15'], ['Visit is on 28 Dec', '2026-12-28'],
    // No end is told, or the day does not exist.
    ['The school tender closes on 14 March 2027', null], ['The office was begun on 3 June 2019', null], ['Fixed until 31 February 2027', null], ['12 rooms and 3 stairs until now', null],
  ] as const) assert.equal(spanOf(text, said).until, until, text)
  assert.equal(spanOf('New rate from 1 April 2027', said).from, '2027-04-01')
})

test('huge and odd texts take no time', () => {
  const at = Date.now()
  for (const t of ['kal '.repeat(20_000), 'a'.repeat(100_000), 'गा'.repeat(30_000)]) { areaOf(t); isRule(t) }
  datesIn('agle '.repeat(4000), said)
  spanOf('12 '.repeat(20_000), said)
  spanOf('3 march '.repeat(5000), said)
  assert.ok(Date.now() - at < 5000, `${Date.now() - at}`)
})

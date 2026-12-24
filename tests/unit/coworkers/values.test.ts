// Figures and dates in one plain form, and quotes checked with them.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { quoteTrouble } from '../../../lib/coworkers/quotes'
import { heldBy, sameValue, valuesIn } from '../../../lib/coworkers/values'

const numbers = (s: string) => valuesIn(s).numbers.map((n) => (n.unit ? `${n.n} ${n.unit}` : n.n))

test('amounts: commas, lakh and crore, Hindi digits and words, decimals', () => {
  const rows: Array<[string, string[]]> = [
    ['Rs. 5,00,000/-', ['500000']], ['₹5 lakh', ['500000']], ['1.5 lakhs', ['150000']], ['2.25 crore', ['22500000']], ['रु. ५,००,०००', ['500000']], ['५ लाख', ['500000']], ['0.125', ['0.125']], ['12.50', ['12.5']], ['007', ['7']],
    ['1.2345678 lakh', ['123456.78']], ['5 lakh sq ft', ['500000 sqft']], ['3.5 m and 12 feet', ['3.5 m', '12 ft']], ['2% of cost', ['2 %']], ['120 m²', ['120 sqm']], ['no figures', []], ['', []], ['9'.repeat(40), ['9'.repeat(40)]],
  ]
  for (const [s, want] of rows) assert.deepEqual(numbers(s), want, s)
})

test('dates: every common way to write one day is that day', () => {
  for (const s of ['15 January 2027', '15th Jan, 2027', 'January 15, 2027', '15.01.2027', '15/01/2027', '15-1-27', '2027-01-15', '15-Jan-2027', '15 जनवरी 2027', '१५.०१.२०२७', '15 of January 2027', "15 Jan '27"]) assert.deepEqual(valuesIn(s), { dates: ['2027-01-15'], times: [], numbers: [] }, s)
  assert.deepEqual(valuesIn('15 January').dates, ['-01-15'])
  assert.deepEqual(valuesIn('01/25/2027').dates, ['2027-01-25'], 'no month 25, so it is the other way round')
  assert.deepEqual(valuesIn('31.02.99999').dates, [])
  assert.deepEqual(valuesIn('Clause 4.2.1').dates, [])
  assert.deepEqual(valuesIn('may 5 bids be opened').numbers.length + valuesIn('may 5 bids be opened').dates.length, 1)
  assert.deepEqual(valuesIn('5:00 pm').times, ['17:00'])
  for (const s of ['17:00', '5 pm', '5.00 p.m.', '17.00 hrs', '1700 hours']) assert.deepEqual(valuesIn(s), { dates: [], times: ['17:00'], numbers: [] }, s)
  assert.deepEqual([valuesIn('12 am').times, valuesIn('12:30 pm').times], [['00:00'], ['12:30']])
})

test('held: every figure of the fact must be in the quote, with its unit', () => {
  const yes: Array<[string, string]> = [
    ['The fee is Rs 5 lakh', 'Earnest money: Rs. 5,00,000/-'], ['Last date is 15 January 2027', 'on or before 15.01.2027 up to 17:00 hrs'], ['By 5 pm on 15 January', 'before 15.01.2027 up to 17:00 hrs'], ['Work is due in 2027', 'finished by 15.01.2027'], ['There are 3 bids', 'three bids were received'],
    ['The setback is 3 metres', 'setback of 3.0 m on the front'], ['No figures here', 'some words only'],
  ]
  const no: Array<[string, string]> = [
    ['The fee is Rs 50 lakh', 'Earnest money: Rs. 5,00,000/-'], ['Last date is 16 January 2027', 'before 15.01.2027'], ['Last date is 15 January 2027', 'before 15 January'], ['By 6 pm', 'up to 17:00 hrs'], ['The setback is 3 feet', 'setback of 3 m on the front'], ['It takes 6 months', 'within 6 weeks of the order'], ['15 bids', 'before 15.01.2027'],
  ]
  for (const [c, q] of yes) assert.equal(heldBy(c, q), true, `${c} <- ${q}`)
  for (const [c, q] of no) assert.equal(heldBy(c, q), false, `${c} <- ${q}`)
})

test('the same value or not', () => {
  const same: Array<[string, string]> = [['Rs 5 lakh', '5,00,000'], ['15 Jan 2027', '15.01.2027, 5 pm'], ['15 January', '15.01.2027'], ['M/s Lotus Builders Pvt Ltd', 'M/s. Lotus Builders'], ['Yes', 'yes.'], ['3 m', '3.0 metres'], ['15 January 2027', '15 Jan 2027 (extended by 7 days)'], ['10', '10 m']]
  const other: Array<[string, string]> = [['Rs 5 lakh', '50,000'], ['15 Jan 2027', '22 Jan 2027'], ['3 m', '3 ft'], ['Yes', 'No'], ['allowed', 'not allowed'], ['Lotus Builders', 'Lily Builders'], ['15.01.2027, 3 pm', '15.01.2027, 5 pm'], ['10 m', '10 m and 12 m'], ['15 Jan 2027', '15'], ['', 'x']]
  for (const [a, b] of same) { assert.equal(sameValue(a, b), true, `${a} = ${b}`); assert.equal(sameValue(b, a), true, `${b} = ${a}`) }
  for (const [a, b] of other) { assert.equal(sameValue(a, b), false, `${a} / ${b}`); assert.equal(sameValue(b, a), false, `${b} / ${a}`) }
})

const PAGE = `# Notice 14 of 2026, a b c, is it so
Last date for bids: 15.01.2027 up to 17:00 hrs [4]
Item | Amount |
Earnest money | Rs. 5,00,000/- |
The bid docu-
ment costs Rs. 2,000 and is not refundable.
निविदा की अंतिम तिथि १५ जनवरी २०२७ है।
Plot depth 112 m, setback 12 m.`
test('quotes: found through line breaks, marks and link numbers; changed ones are not', () => {
  const ok: Array<[string, string]> = [
    ['The last date is 15 January 2027, 5 pm', 'Last date for bids: 15.01.2027 up to 17:00 hrs'], ['Earnest money is Rs 5 lakh', 'Earnest money | Rs. 5,00,000/-'], ['It costs Rs 2,000', '“The bid document costs Rs. 2,000 and is not refundable.”'],
    ['Last date: 15 January 2027', 'निविदा की अंतिम तिथि १५ जनवरी २०२७ है'], ['The setback is 12 m', 'setback 12 m'.padStart(20).trim() === 'setback 12 m' ? 'Plot depth 112 m, setback 12 m' : ''],
  ]
  for (const [c, q] of ok) assert.equal(quoteTrouble(c, q, PAGE), null, q)
  assert.equal(quoteTrouble('x', 'The bid document costs Rs. 2,000 and is refundable', PAGE), 'quote-not-on-the-page')
  assert.equal(quoteTrouble('x', 'Last date for bids: 16.01.2027', PAGE), 'quote-not-on-the-page')
  assert.equal(quoteTrouble('x', 'Last date for bids … 17:00 hrs', PAGE), 'quote-not-on-the-page', 'no leaving out')
  assert.equal(quoteTrouble('The last date is 16 January 2027', 'Last date for bids: 15.01.2027', PAGE), 'number-not-in-the-quote')
  assert.equal(quoteTrouble('It is 4 days', 'Last date for bids: 15.01.2027 up to 17:00 hrs [4]', PAGE), 'number-not-in-the-quote', 'a link number is no figure')
  assert.equal(quoteTrouble('[P5] says so', 'Last date for bids: 15.01.2027', PAGE), null, 'nor is the name of a page')
  assert.equal(quoteTrouble('x', 'depth 12 m, setback', PAGE.replace('112', '1 12').replace('1 12', '112')), 'quote-not-on-the-page', 'whole words only')
  assert.equal(quoteTrouble('x', '12 m, setback 12 m', PAGE), 'quote-not-on-the-page', '112 m is not 12 m')
  for (const q of ['', '   ', 'Rs. 2,000', 'the', 'a b c', 'is it so']) assert.equal(quoteTrouble('x', q, PAGE), 'quote-too-short', q)
})

test('nothing here is slow on a huge or strange text', () => {
  const at = performance.now()
  for (const s of ['1'.repeat(200_000), '1,'.repeat(100_000), '1.'.repeat(100_000), '15 jan '.repeat(30_000), ' '.repeat(200_000), 'न'.repeat(200_000)]) valuesIn(s)
  assert.ok(performance.now() - at < 5000, `${performance.now() - at} ms`)
})

test('a time without am or pm takes it from the end of its span', () => {
  const same: Array<[string, string[]]> = [['3:30–4:30 pm', ['15:30', '16:30']], ['3:30 to 4:30 p.m.', ['15:30', '16:30']], ['11:30-12:30 pm', ['11:30', '12:30']], ['10 to 6 pm', ['10:00', '18:00']], ['11 – 1 am', ['23:00', '01:00']], ['9-10:30 am', ['09:00', '10:30']], ['12:15 – 1 pm', ['12:15', '13:00']], ['10 am – 6 pm', ['10:00', '18:00']]]
  for (const [s, times] of same) assert.deepEqual(valuesIn(s).times, times, s)
  assert.deepEqual(valuesIn('Plot 12 - 4 pm'), { dates: [], times: ['16:00'], numbers: [{ n: '12', unit: null }] })
  assert.deepEqual(valuesIn('5 May 2027 - 4 pm').times, ['16:00'])
})

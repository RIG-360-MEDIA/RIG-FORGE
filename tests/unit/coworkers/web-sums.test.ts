// Sums from two quoted figures, and what kind of page a site really showed. Plain code, no model.
import assert from 'node:assert/strict'
import test from 'node:test'

import { kindOf } from '../../../lib/coworkers/page-kind'
import { workOut, type SumAsked } from '../../../lib/coworkers/web-sums'

const QUOTES: Record<number, string> = { 1: 'Turnover was Rs. 5,00,00,000', 2: 'Turnover was Rs. 5.88 crore', 3: 'The hall has 400 sq m', 4: 'It took 12 days', 5: 'It took 0 days', 6: 'The grant was $ 5,000', 7: 'बजट ५ लाख रुपये' }
const go = (fact: string, how: SumAsked['how'], a: number, aValue: string, b: number, bValue: string) => workOut({ fact, how, a, aValue, b, bValue }, (n) => QUOTES[n] ?? null)

test('right sums pass, also when rounded as the fact is written', () => {
  for (const r of [
    go('Turnover rose by 18%', 'percent', 1, 'Rs 5 crore', 2, 'Rs 5.88 crore'), go('Turnover rose by 17.6 percent', 'percent', 1, 'Rs 5 crore', 2, 'Rs 5.88 crore'), go('Together it is Rs 10.88 crore', 'sum', 1, '5 crore', 2, '5.88 crore'), go('It fell by 15%', 'percent', 2, 'Rs 5.88 crore', 1, 'Rs 5 crore'),
    go('It is Rs 88 lakh more', 'difference', 1, 'Rs 5 crore', 2, 'Rs 5.88 crore'), go('That is Rs 1,25,000 for each sq m', 'ratio', 1, 'Rs 5 crore', 3, '400 sq m'), go('The rate is Rs 1.47 lakh per sq m', 'ratio', 2, 'Rs 5.88 crore', 3, '400 sq m'), go('Together Rs 5.05 crore', 'sum', 1, 'Rs 5 crore', 7, '५ लाख'),
  ]) assert.ok(r.ok, JSON.stringify(r))
})

test('wrong sums, wrong units, wrong ways and made-up figures do not', () => {
  const no: Array<[ReturnType<typeof go>, RegExp]> = [
    [go('Turnover rose by 19%', 'percent', 1, 'Rs 5 crore', 2, 'Rs 5.88 crore'), /another figure/], [go('Turnover fell by 18%', 'percent', 1, 'Rs 5 crore', 2, 'Rs 5.88 crore'), /went up, not down/], [go('It rose by 15%', 'percent', 2, 'Rs 5.88 crore', 1, 'Rs 5 crore'), /went down, not up/],
    [go('Together 412', 'sum', 3, '400 sq m', 4, '12 days'), /do not count the same/], [go('Together 5,00,05,000', 'sum', 1, 'Rs 5,00,00,000', 6, '$ 5,000'), /do not count the same/], [go('x 1', 'ratio', 4, '12 days', 5, '0 days'), /divided by nothing/], [go('x 1%', 'percent', 5, '0 days', 4, '12 days'), /divided by nothing/],
    [go('It rose by 40%', 'percent', 1, 'Rs 5 crore', 2, 'Rs 7 crore'), /does not stand in the quote/], [go('It rose', 'percent', 1, 'Rs 5 crore', 2, 'Rs 5.88 crore'), /another figure/], [go('x 1', 'sum', 1, 'a lot', 2, 'Rs 5.88 crore'), /exactly one figure/], [go('x 1', 'sum', 1, '5 or 6', 2, 'Rs 5.88 crore'), /exactly one figure/], [go('x 1', 'sum', 9, '5', 1, '5'), /did not pass/],
    [go('The rate is Rs 2 lakh per sq m', 'ratio', 2, 'Rs 5.88 crore', 3, '400 sq m'), /another figure/],
  ]
  for (const [r, why] of no) { assert.equal(r.ok, false, JSON.stringify(r)); assert.match(r.why!, why) }
})

test('a long page is a page, whatever words stand in it; a normal short one too', () => {
  const long = 'A page about session expired errors, captcha and login. No records found. '.repeat(60)
  assert.equal(kindOf('Help', long), 'normal')
  for (const s of ['', 'Login Register Home', 'The hall is 404 sq m and opens at 5', 'No tree may be cut. The office is open.', 'Session 3 is over at noon? No, the session on water starts then.'.replace('is over at noon? No, the session on water', 'about water'), 'There are no fees for this.']) assert.equal(kindOf('Notice', s), 'normal', s)
  for (const [s, k] of [['0 records found', 'empty list'], ['There are currently no open tenders', 'empty list'], ['Nothing to display', 'empty list'], ['कोई रिकॉर्ड नहीं मिला', 'empty list'], ['404 Not Found', 'not working'], ['The site is under maintenance', 'not working'], ['Please sign in to continue', 'sign in'], ['कृपया लॉगिन करें', 'sign in'], ['Enter the captcha shown', 'robot check'], ['Session timed out', 'session expired']] as const) assert.equal(kindOf('', s), k, s)
})

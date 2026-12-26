// A quote is judged in its place on the page: the heading above a list, the beginning of its sentence, the number of its rule.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { roundOf, sentenceOf, withoutPlaces } from '../../../lib/coworkers/quote-place'
import { troubleOf } from '../../../lib/coworkers/web-check'

const PAGE = `Harbour Safety Rules
27. Buildings that need a clearance. The following classes of buildings need a clearance from the Harbour Service:
(6) Hotels having height more than 12 meters.
(7) Workshops having height more than 15 meters or comprised of five or more stories.
35. Papers for the certificate. Every year the owner shall send online:
a) Declaration in Form 'K'
b) Fee of Rupees One Thousand through the payment page.
Questions
Ans-12 The department does not charge any fees for approval of the plan. The certificate is valid for 5 years for homes (other than hostels) and 3 years for workshops.`

test('the heading of a list and the lines beside it are shown with the quote', () => {
  const round = roundOf(PAGE, '(7) Workshops having height more than 15 meters')!
  assert.match(round, /need a clearance from the Harbour Service/)
  assert.match(round, /Declaration in Form/)
  assert.equal(roundOf(PAGE, 'words that stand nowhere on it'), null)
  const long = `${'x y z. '.repeat(3000)}The ferry leaves at nine sharp. ${'x y z. '.repeat(3000)}`
  assert.ok(roundOf(long, 'The ferry leaves at nine sharp')!.length < 2200)
})

test('a quote is read with the beginning of its sentence, not with the sentence before', () => {
  assert.match(sentenceOf(PAGE, 'charge any fees for approval of the plan'), /^(?:Questions\s+)?Ans-12 The department does not charge any fees for approval of the plan$/)
  assert.equal(sentenceOf(PAGE, 'b) Fee of Rupees One Thousand'), 'b) Fee of Rupees One Thousand')
})

test('a "does not" that was cut off clears the right fact and catches the wrong one', () => {
  const quote = 'charge any fees for approval of the plan'
  assert.equal(troubleOf({ fact: 'The department does not charge any fees for approval of the plan', quote }, PAGE), null)
  assert.equal(troubleOf({ fact: 'The department charges fees for approval of the plan', quote }, PAGE), 'says-the-opposite')
})

test('the number of a rule may stand above the quote; a figure may not', () => {
  const quote = '(7) Workshops having height more than 15 meters or comprised of five or more stories'
  assert.equal(troubleOf({ fact: 'Rule 27(7) names workshops having height more than 15 meters', quote }, PAGE), null)
  assert.equal(troubleOf({ fact: 'Rule 99(7) names workshops having height more than 15 meters', quote }, PAGE), 'number-not-in-the-quote')
  assert.equal(troubleOf({ fact: 'Rule 27(7) names workshops having height more than 12 meters', quote }, PAGE), 'number-not-in-the-quote')
  assert.equal(troubleOf({ fact: 'Workshops of 27 meters need a clearance', quote }, PAGE), 'number-not-in-the-quote')
  assert.equal(withoutPlaces('Section 27 holds 35 lines', PAGE, quote).replace(/\s+/g, ' '), ' holds 35 lines')
})

test('a question is read with its answer, and the year in the name of a law is no figure to be proven', () => {
  const page = `Harbour Act, 2022

### Is there any fee for applying online? [4]

No fee has to be paid for applying online.

The Harbour Master shall issue the certificate within a month of the application.`
  const quote = 'Is there any fee for applying online?'
  assert.equal(troubleOf({ fact: 'No fee has to be paid for applying online', quote }, page), null)
  assert.equal(troubleOf({ fact: 'A fee has to be paid for applying online', quote }, page), 'says-the-opposite')
  const month = 'shall issue the certificate within a month of the application'
  assert.equal(troubleOf({ fact: 'Under the 2022 Act the certificate is issued within a month of the application', quote: month }, page), null)
  assert.equal(troubleOf({ fact: 'Under the 2019 Act the certificate is issued within a month of the application', quote: month }, page), 'number-not-in-the-quote')
  assert.equal(troubleOf({ fact: 'The certificate is issued within a month, from 2022 on', quote: month }, page), 'number-not-in-the-quote')
})

test('"free of charge" in Hindi says that there is no fee', () => {
  const page = '### ऑनलाइन आवेदन के लिए क्या कोई शुल्क जमा करना पड़ता है? [4]\n\nऑनलाइन आवेदन एक निःशुल्क प्रक्रिया है।'
  assert.equal(troubleOf({ fact: 'The online application is free, no fee has to be paid', quote: 'ऑनलाइन आवेदन के लिए क्या कोई शुल्क जमा करना पड़ता है?' }, page), null)
})

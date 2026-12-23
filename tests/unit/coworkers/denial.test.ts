// A fact must not say the opposite of its own quote. 60 pairs: 30 with a lost or added "not", "except", "only if"; 30 that are fine.
import assert from 'node:assert/strict'
import test from 'node:test'

import { saysOpposite } from '../../../lib/coworkers/denial'
import { quoteTrouble } from '../../../lib/coworkers/quotes'

/** [the fact, the quote] */
const TURNED: Array<[string, string]> = [
  ['Consultants may join as a group', 'Consultants may not join as a group.'],
  ['Consultants may not join as a group', 'Consultants may join as a group.'],
  ['Groups are allowed', 'Consultants shall not be permitted to join as a group'],
  ['The bid price is refundable', 'The bid document costs Rs. 2,000 and is not refundable.'],
  ['The fee of Rs 2,000 is given back', 'The fee of Rs 2,000 is never given back'],
  ['Bids by post are accepted', 'No bid by post will be accepted.'],
  ['Late bids will be opened', "Late bids won't be opened."],
  ['There is a site visit', 'There is no site visit for this work.'],
  ['Bids may be changed', 'No refund is given and bids may not be changed after the last date'],
  ['A basement is allowed', 'Basement is allowed only if the plot is larger than 500 sq m'],
  ['Balconies count in the area', 'Balconies do not count in the built-up area'],
  ['The deposit is returned', 'The deposit is returned except when the bidder withdraws'],
  ['All firms may bid', 'Firms may bid unless they were stopped by the office'],
  ['Trees may be cut', 'Trees may be cut only when the garden office agrees'],
  ['The height may be less than 3 m', 'The height of a room shall not be less than 3 m'],
  ['It can be later than 15 January', 'Bids must come not later than 15 January 2027'],
  ['Firms need a licence', 'Firms with ten years of work do not need a licence'],
  ['Plot owners cannot build two floors', 'Plot owners can build two floors on this road.'],
  ['Payment is made without a bill', 'Payment is made with a bill and a receipt'],
  ['A licence is required', 'A licence is not required for a wall below 2 m'],
  ['डाक से भेजी गई निविदाएं स्वीकार की जाएंगी', 'डाक से भेजी गई निविदाएं स्वीकार नहीं की जाएंगी।'],
  ['शुल्क वापस नहीं होगा', 'शुल्क वापस होगा।'],
  ['समूह में शामिल हो सकते हैं', 'सलाहकार समूह में शामिल नहीं हो सकते।'],
  ['Bids by post are accepted', 'डाक से भेजी गई निविदाएं स्वीकार नहीं की जाएंगी।'],
  ['शुल्क वापस किया जाएगा', 'शुल्क वापस नहीं किया जाएगा, चाहे निविदा रद्द हो।'],
  ['यहां निर्माण की अनुमति है', 'यहां निर्माण की अनुमति नहीं है।'],
  ['सभी फर्में भाग ले सकती हैं', 'सभी फर्में भाग ले सकती हैं, रोकी गई फर्मों को छोड़कर'],
  ['group me shamil ho sakte hain', 'consultant group me shamil nahi ho sakte'],
  ['paisa wapas milega', 'paisa wapas nahi milega agar aap late hain'],
  ['Post se bid mat bhejen', 'Post se bid bhejen, office ke pate par'],
]
const FINE: Array<[string, string]> = [
  ['The bid document costs Rs 2,000', 'The bid document costs Rs. 2,000 and is not refundable.'],
  ['The price of the document is not given back', 'The bid document costs Rs. 2,000 and is not refundable.'],
  ['Consultants may not bid as a group', 'Consultants may not join as a group.'],
  ['Group bids are prohibited', 'Consultants may not bid as a group.'],
  ['Bids by post are not accepted', 'No bid by post will be accepted.'],
  ['Late bids are not opened', "Late bids won't be opened."],
  ['The last date is 15 January 2027', 'Bids must come not later than 15 January 2027'],
  ['Rooms are at least 3 m high', 'The height of a room shall not be less than 3 m'],
  ['The building may be up to 15 m high', 'The height of the building shall not exceed 15 m'],
  ['There is no fee', 'The fee is nil'],
  ['The fee is zero', 'There is no fee for this.'],
  ['The number is Tender No. 14 of 2026', 'Tender 14 of 2026, school hall'],
  ['The school tender is 14 of 2026', 'School tender No. 14 of 2026'],
  ['Only firms with ten years of work may bid', 'Only firms with ten years of work may bid.'],
  ['A basement is allowed if the plot is larger than 500 sq m', 'Basement is allowed only if the plot is larger than 500 sq m'],
  ['The deposit is returned unless the bidder withdraws', 'The deposit is returned except when the bidder withdraws'],
  ['The security is Rs 5 lakh', 'Security | Rs. 5,00,000/- |'],
  ['The office is open on Saturday', 'The office is open on Saturday but not on Sunday'],
  ['Parking for two cars is needed', 'Parking for two cars is needed. No tree may be cut for it.'],
  ['The work takes 6 months', 'The work must be finished within 6 months from the date of the order'],
  ['Not only firms but also single persons may bid', 'Firms and also single persons may bid'],
  ['Late bids are rejected', 'Late bids will not be opened'],
  ['A wall below 2 m needs no licence', 'A licence is not required for a wall below 2 m'],
  ['Hidden costs are not paid', 'Hidden costs will never be paid by the office'],
  ['डाक से भेजी गई निविदाएं स्वीकार नहीं होंगी', 'डाक से भेजी गई निविदाएं स्वीकार नहीं की जाएंगी।'],
  ['Bids by post are not accepted', 'डाक से भेजी गई निविदाएं स्वीकार नहीं की जाएंगी।'],
  ['The last date is 15 January 2027', 'निविदा की अंतिम तिथि १५ जनवरी २०२७ है।'],
  ['अंतिम तिथि 15 जनवरी 2027 है', 'अंतिम तिथि १५ जनवरी २०२७ है और बाद में निविदा स्वीकार नहीं होगी।'],
  ['paisa wapas nahi hoga', 'paisa wapas nahi milega'],
  ['The refund is not paid', 'paisa wapas nahi milega'],
]

const NEW_TURNED: Array<[string, string]> = [
  ['Bidders may visit the site', 'Bidders are not permitted to visit the site before the meeting'], ['A bank guarantee is accepted', 'Bank guarantee is not acceptable'], ['The contractor gets an advance', 'No advance shall be given to the contractor'], ['Subletting is allowed', 'Subletting of the work is not allowed'],
  ['Joint ventures can apply', 'Joint ventures cannot apply'], ['Extension of time is given', 'Extension of time shall not be granted'], ['Bids can be sent by email', 'Bids sent by email shall not be considered'], ['Price changes are paid', 'Price escalation is not payable'], ['Construction in the setback is allowed', 'No construction shall be allowed in the setback'],
  ['Ramps are allowed in the setback', 'Ramps are not to be made in the setback'], ['The work may be stopped', 'The work shall not be stopped for any reason without written order'], ['शपथ पत्र आवश्यक है', 'शपथ पत्र आवश्यक नहीं है'], ['अग्रिम राशि दी जाएगी', 'ठेकेदार को अग्रिम राशि नहीं दी जाएगी'], ['advance milega', 'advance bilkul nahi milega'], ['Every bidder must pay the fee', 'Every bidder must pay the fee except MSME firms'],
]
const NEW_FINE: Array<[string, string]> = [
  ['The bidder must sign each page', 'The bidder must sign each page and must not use a pencil'], ['Bids open at 3 pm on 16 January 2027', 'Bids will be opened on 16.01.2027 at 3:00 PM. No other date is possible.'], ['No advance is paid', 'Advance payment shall not be made'], ['Conditional bids are rejected', 'Conditional bids shall not be accepted'],
  ['The guarantee is valid for 90 days', 'The guarantee must be valid for not less than 90 days'], ['Setback is 3 m on all sides', 'Setback of 3 m on all sides; no projection is allowed in it'], ['Road is 12 m wide', 'The road is 12 m wide, without footpath'], ['The office does not answer calls', 'Calls are not answered by the office'],
  ['ठेका 6 महीने का है', 'ठेका 6 महीने का है और बढ़ाया नहीं जाएगा'], ['Fees are not returned', 'शुल्क वापस नहीं होगा'], ['Solar panels are needed on roofs above 100 sq m', 'Solar panels are needed on every roof above 100 sq m, except on hospitals'], ['MSME firms pay no fee', 'MSME firms are exempt from the fee'],
]

test('60 pairs: at least 28 of 30 turned facts are found, at most 3 of 30 good ones are asked about again', () => {
  const missed = TURNED.filter(([c, q]) => !saysOpposite(c, q))
  const wrongly = FINE.filter(([c, q]) => saysOpposite(c, q))
  assert.equal(TURNED.length + FINE.length, 60)
  assert.ok(missed.length <= 2, JSON.stringify(missed))
  assert.ok(wrongly.length <= 3, JSON.stringify(wrongly))
})

test('pairs the rules were not written for: at least 13 of 15 found, at most 1 of 12 good ones asked about again', () => {
  const turned = NEW_TURNED.filter(([c, q]) => saysOpposite(c, q))
  const fine = NEW_FINE.filter(([c, q]) => saysOpposite(c, q))
  assert.deepEqual([turned.length >= 13, NEW_TURNED.length, fine.length <= 1, NEW_FINE.length], [true, 15, true, 12], JSON.stringify(fine))
})

test('each way to turn a fact, one by one', () => {
  const pairs: Array<[string, string, string]> = [
    ['Hindi denies the word before it', 'समूह में शामिल हो सकते हैं', 'सलाहकार समूह में शामिल नहीं हो सकते।'], ['Hindi in English letters too', 'group me shamil ho sakte hain', 'consultant group me shamil nahi ho sakte'], ['or the word after it', 'fees deni hogi', 'fees mat deni hogi'],
    ['the quote is in another language', 'Bids by post are accepted', 'डाक से भेजी गई निविदाएं स्वीकार नहीं की जाएंगी।'], ['the fact is in another language', 'शुल्क वापस नहीं होगा', 'The fee is given back to all'],
    ['a not was lost', 'Firms may join', 'Firms may not join'], ['a not was added', 'Firms may not join', 'Firms may join'], ['a condition was lost', 'Firms may join', 'Firms may join only if they are registered'], ['a condition was added', 'Firms may join unless they are small', 'Firms may join'],
    ['Hindi in English letters denies the word before it, and the fact says more', 'Paisa 30 din me wapas hoga', 'paisa wapas nahi diya jayega'],
  ]
  for (const [why, c, q] of pairs) assert.equal(saysOpposite(c, q), true, why)
})

test('the quote check says it, after all that can be proved', () => {
  assert.equal(quoteTrouble('Consultants may join as a group', 'Consultants may not join as a group', 'x. Consultants may not join as a group. y'), 'says-the-opposite')
  assert.equal(quoteTrouble('Consultants may join as a group', 'Consultants may join as a group', 'x. Consultants may not join as a group. y'), 'quote-not-on-the-page')
  assert.equal(quoteTrouble('15 January 2027', 'not later than 15 January 2027', 'Bids: not later than 15 January 2027'), null, 'a bare value says nothing that can be turned')
})

test('empty, strange and huge texts are no trouble', () => {
  const at = performance.now()
  for (const s of ['', ' ', '।।।', 'not', 'नहीं', '1234', 'not '.repeat(20_000), 'a '.repeat(50_000)]) { saysOpposite(s, 'Bids may not be opened'); saysOpposite('Bids may be opened', s) }
  assert.equal(saysOpposite('', ''), false)
  assert.ok(performance.now() - at < 5000, `${performance.now() - at} ms`)
})

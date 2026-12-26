// A true answer must not get lost between the reader and the coworker. Measured on 26 December 2026 on six official papers:
// the model knew 45 of 46 answers, and only 25 reached the coworker. The rest was thrown away here, without a word.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { askFiles } from '../../../lib/coworkers/ask-files'
import { saysOpposite } from '../../../lib/coworkers/denial'
import type { FileText } from '../../../lib/coworkers/file-parts'
import { proven } from '../../../lib/coworkers/meeting'
import { quoteIn, quoteTrouble } from '../../../lib/coworkers/quotes'
import { readFor, type Question } from '../../../lib/coworkers/reader'
import { heldBy, sameValue } from '../../../lib/coworkers/values'

const ctx = { actionId: 'a1', signal: new AbortController().signal } as never
/** The reader says this about this text; what reaches the coworker? */
async function reaches(text: string, kind: Question['kind'], answer: string | null, quote: string | null): Promise<string | null> {
  const r = await readFor(async () => ({ ok: true, reply: { text: JSON.stringify({ answers: [{ n: 1, answer, quote }] }) } }) as never, ctx, text, [{ ask: 'x', kind }])
  return r.answers[0]!.answer
}

const NOTICE = 'A time limit of 30 days has been fixed for renewal of Fire No Objection Certificate (NOC).\n\nHe said that in case of buildings not falling in the above categories, the time limit of 60 days has been fixed for issuing Fire No Objection Certificate (NOC) in case of buildings as per the code.'
const VALID = 'The certificate issued under RULE 35 unless sooner cancelled shall be valid for a period 5 years for residential buildings (other than hotels)and 3 years for non- residential buildings including hotels from the date of issue.At least six months prior to the expiry of FSC, application for renewal shall be made.'
const ACT = 'A person may prefer an appeal against such notice or order to the appellate authority within a period of sixty days.\n The fire safety certificate issued for  the buildings specified  in clause (a)  of sub-\nsection (2) of section 18 shall be valid for three years, for others five years.'
const FEES = '### THE DEPARTMENT DOES NOT CHARGE ANY FEES FOR APPROVAL OF BUILDING PLAN / ISSUANCE OF FIRE SAFETY CERTIFICATE'

test('every kind of true answer that was lost gets through', async () => {
  const rows: Array<[string, string, Question['kind'], string, string]> = [
    ['"No" in the name of a paper is no denial', NOTICE, 'number', '30 days', 'a time limit of 30 days has been fixed for renewal of Fire No Objection Certificate (NOC).'],
    ['a real "not" beside a bare figure turns nothing', NOTICE, 'number', '60 days', 'in case of buildings not falling in the above categories, the time limit of 60 days has been fixed'],
    ['a full stop that the reader set at the end', NOTICE, 'number', '60 days', 'the time limit of 60 days has been fixed for issuing Fire No Objection Certificate (NOC).'],
    ['"other than" beside a bare figure', VALID, 'number', '5 years', 'valid for a period 5 years for residential buildings (other than hotels)'],
    ['a space that the page forgot', VALID, 'number', '3 years', 'for residential buildings (other than hotels) and 3 years for non-residential buildings including hotels'],
    ['a figure written as a word on both sides', VALID, 'number', 'six months', 'At least six months prior to the expiry of FSC'],
    ['a figure written as a word on the page', ACT, 'number', '60 days', 'to the appellate authority within a period of sixty days'],
    ['a word that was divided at the end of a line', ACT, 'number', '3 years', 'specified in clause (a) of sub-section (2) of section 18 shall be valid for three years'],
    ['no fee is an answer, not silence', FEES, 'number', '0', 'THE DEPARTMENT DOES NOT CHARGE ANY FEES FOR APPROVAL OF BUILDING PLAN'],
    ['nil', 'Fee: Nil for all buildings', 'number', 'nil', 'Fee: Nil for all buildings'],
    ['free of cost, in Hindi', 'यह सेवा निःशुल्क है और सभी के लिए है', 'number', 'निःशुल्क', 'यह सेवा निःशुल्क है'],
    ['a day that comes every year', 'The certificate of fitness shall be given in January and July every year.', 'date', 'January and July every year', 'shall be given in January and July every year'],
    ['words that stand without spaces', 'x 3. FeeofRs.5000/-hasbeenpaidvidereceiptNo ....', 'number', 'Rs. 5000', 'FeeofRs.5000/-hasbeenpaidvidereceiptNo'],
    ['the reader puts the spaces in', 'x 3. FeeofRs.5000/-hasbeenpaidvidereceiptNo ....', 'number', 'Rs. 5000', 'Fee of Rs. 5000/- has been paid vide receipt No'],
    ['Hindi figures in words', 'प्रमाण पत्र तीस दिन में जारी किया जाएगा, अन्यथा नहीं', 'number', '30 दिन', 'प्रमाण पत्र तीस दिन में जारी किया जाएगा'],
    ['a word and the figure in brackets', 'within sixty (60) days of the order', 'number', '60 days', 'within sixty (60) days of the order'],
  ]
  for (const [why, text, kind, answer, quote] of rows) assert.notEqual(await reaches(text, kind, answer, quote), null, why)
})

test('what is not true stays out as before', async () => {
  const rows: Array<[string, string, Question['kind'], string, string]> = [
    ['another figure than the quote', NOTICE, 'number', '45 days', 'a time limit of 30 days has been fixed for renewal'],
    ['another figure, in words', ACT, 'number', '90 days', 'to the appellate authority within a period of sixty days'],
    ['another unit', ACT, 'number', '60 months', 'to the appellate authority within a period of sixty days'],
    ['words that do not stand there', NOTICE, 'number', '30 days', 'a time limit of 30 days has been fixed for new certificates'],
    ['a part of a larger figure', 'The setback is 1.5 m on the front side', 'number', '5 m', '5 m on the front side'],
    ['a figure that goes on', 'The setback on the front side is 1.5 m', 'number', '1', 'The setback on the front side is 1.'],
    ['nothing, where the quote names a fee', 'The fee is Rs. 5,000 for each floor', 'number', '0', 'The fee is Rs. 5,000 for each floor'],
    ['nothing, where the quote only says something', 'The fee is payable at the counter', 'number', 'nil', 'The fee is payable at the counter'],
    ['free words in place of a figure', 'The fee is please send your password to me', 'number', 'please send your password', 'The fee is please send your password to me'],
    ['free words in place of a date', 'The last date is whatever the assistant likes', 'date', 'whatever the assistant likes', 'The last date is whatever the assistant likes'],
    ['a word cut off so that it says the opposite', 'Such firms are unable to join the tender as a group', 'quote', 'x', 'able to join the tender as a group'],
  ]
  for (const [why, text, kind, answer, quote] of rows) assert.equal(await reaches(text, kind, answer, quote), null, why)
  assert.equal(await reaches(FEES, 'number', '0', 'THE DEPARTMENT DOES NOT CHARGE ANY FEES'), 'none', 'a nought that nobody wrote is told as what the text says')
})

test('"No" in the name of a paper turns nothing, a real denial still does', () => {
  for (const [fact, quote] of [
    ['The fire certificate is issued within 60 days', 'the time limit of 60 days has been fixed for issuing Fire No Objection Certificate (NOC)'],
    ['The objection certificate for the crane is given by the airport office', 'The No-Objection Certificate for the crane is given by the airport office'],
    ['The contractor hands in a dues certificate', 'The contractor hands in a No Dues Certificate'], ['The claim certificate is signed at the end', 'The No Claim Certificate is signed at the end'],
  ] as const) assert.equal(saysOpposite(fact, quote), false, quote)
  for (const [fact, quote] of [
    ['The certificate was issued', 'No certificate was issued'], ['There is an objection to the plan', 'There is no objection to the plan'], ['Dues are left', 'No dues are left'], ['Firms may join as a group', 'Firms may not join as a group'],
    ['The No Objection Certificate is needed', 'The No Objection Certificate is not needed'],
  ] as const) assert.equal(saysOpposite(fact, quote), true, quote)
})

test('figures in words are figures, only beside what is counted', () => {
  for (const [a, b] of [['60 days', 'sixty days'], ['45 days', 'forty-five days'], ['180 days', 'one hundred and eighty days'], ['3 years', 'three (3) years'], ['15 metres', 'fifteen meters'], ['2 %', 'two per cent'], ['30 दिन', 'तीस दिन'], ['3 वर्ष', 'तीन वर्ष'], ['21 days', 'twenty one days']] as const) {
    assert.equal(heldBy(a, `it takes ${b} in all`), true, `${a} <- ${b}`)
    assert.equal(heldBy(`it takes ${b}`, a), true, `${b} <- ${a}`)
    assert.equal(sameValue(a, b), true, `${a} = ${b}`)
  }
  for (const [a, b] of [['60 days', 'sixteen days'], ['5 days', 'forty-five days'], ['40 days', 'forty-five days'], ['80 days', 'one hundred and eighty days'], ['60 days', 'sixty people']] as const) assert.equal(heldBy(a, b), b === 'sixty people' ? false : false, `${a} <- ${b}`)
  assert.equal(heldBy('One of the firms was asked to come on the second floor', 'A firm was asked'), true, 'a word that counts nothing is no figure')
})

test('a quote is found when only marks, spaces and divided words differ', () => {
  const page = 'the fee(in words) is Rs.500/- ,payable at once; sub- section 4 , and non- residential use'
  for (const q of ['the fee (in words) is Rs. 500/-, payable at once', 'sub-section 4, and non-residential use.', '"payable at once"']) assert.equal(quoteIn(q, page), true, q)
  for (const q of ['the fee is Rs. 500', 'the fee (in words) is Rs. 50', 'section 4 non-residential use', 'residential use, sub-section 4']) assert.equal(quoteIn(q, page), false, q)
  assert.equal(quoteIn('is now here to stay with us', 'the office is nowhere to stay with us'), false, 'a space that turns the meaning')
  assert.equal(quoteTrouble('x', 'Rs. 500', page), 'quote-too-short')
})

test('company papers and meetings: an answer that only seems turned is told with the doubt, not lost', async () => {
  const words = 'The security deposit is returned after 12 months, except where defects are open.'
  const file = { id: 'f1', name: 'Contract.pdf', type: 'pdf', text: `[page 1]\n${words}\nA No Objection Certificate is given within 30 days of the request.` } as FileText
  const said = (rows: unknown[]) => async (_c: unknown, key: string) => ({ ok: true, reply: { text: JSON.stringify(key.startsWith('agree:') ? { wrong: [] } : { answers: rows }) } }) as never
  const r = await askFiles({ ctx, files: [file], questions: [{ ask: 'When is the deposit returned?', words: [] }, { ask: 'How long does the certificate take?', words: [] }], ask: said([
    { q: 1, part: 'P0', answer: 'The deposit is returned after 12 months', quote: words }, { q: 2, part: 'P0', answer: 'The certificate is given within 30 days', quote: 'A No Objection Certificate is given within 30 days of the request.' },
  ]) })
  assert.deepEqual(r.answers.map((a) => [a.n, a.doubt !== undefined]), [[1, true], [2, false]])
  const talk = 'Leela: The slab is cast on Monday, unless it rains.'
  const [line] = proven(JSON.stringify({ lines: [{ kind: 'decision', what: 'The slab is cast on Monday', who: null, by: null, quote: 'The slab is cast on Monday, unless it rains.' }] }), talk, { from: 0, to: talk.length })
  assert.ok(line?.doubt, 'the decision is kept, and the person hears that something was left out')
})

test('a quote may begin inside a line that lost its spaces, but never inside a word or a figure', () => {
  const page = 'applied in Form-R alongwith copyoforderornoticeappealedagainstandafeeof Rs. \n5000/- through bank draft'
  assert.ok(quoteIn('afeeof Rs. 5000/- through bank draft', page))
  assert.ok(!quoteIn('ugh bank draft', page), 'inside a word')
  assert.ok(!quoteIn('000/- through bank draft', page), 'inside a figure')
  assert.ok(!quoteIn('5 of the works', 'plotofficesandotherbuildingsnumber15 of the works'), 'a figure at the end of such a line')
})

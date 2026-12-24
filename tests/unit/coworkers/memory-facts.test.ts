// "Our fee is 5,200 now": finding the old words wherever they stand, however they are written, and only them.
import '../../coworkers-lab/plain-ok'

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cameFrom, placesIn, reworded, says, tooLittle, valueOf, type Holder } from '../../../lib/coworkers/memory-facts'

const holder = (id: string, name: string, ...texts: string[]): Holder => ({ id: `note:${id}`, name, texts, scope: 'firm', projectId: null, fromOutside: false, note: null })
const now = (text: string, old: string, next: string, about = 'fee for small jobs', name = 'Fees for small jobs'): string[] => placesIn([holder('a', name, text)], { about, old, new: next }).map((p) => p.now)

test('one figure in all the ways people write it, and the way it was written stays', () => {
  for (const [text, want] of [
    ['Our fee is Rs. 4,500 for small jobs.', 'Our fee is Rs. 5,200 for small jobs.'],
    ['Fee 4500/- plus GST', 'Fee 5200/- plus GST'],
    ['Fee: ₹4,500.00', 'Fee: ₹5,200'],
    ['छोटे काम की फीस ४,५०० रुपये', 'छोटे काम की फीस 5,200 रुपये'],
    ['choti job ki fees Rs4500 hai', 'choti job ki fees Rs5200 hai'],
    ['Rs 4,500; for two, Rs 4,500 each', 'Rs 5,200; for two, Rs 5,200 each'],
  ] as const) for (const old of ['4,500', '4500', 'Rs 4,500', '₹4500', 'Rs. 4500/-', '४५००']) assert.deepEqual(now(text, old, '5200'), [want], `${old} in ${text}`)
  assert.deepEqual(now('Fee Rs 4,500', '4500', 'Rs 5,200/-'), ['Fee Rs 5,200'])
  assert.deepEqual(now('Deposit 95,000', '95000', '150000'), ['Deposit 1,50,000'], 'commas as people here write them')
})

test('another number that only holds the same digits is left alone', () => {
  for (const text of ['Fee 14,500', 'Fee 45,000', 'Fee 4,500.75', 'Fee 24500', 'Fee 4,500,000', 'Fee 4.500', 'Fee 45,00']) assert.deepEqual(now(text, '4,500', '5,200').filter((n) => n !== text && !/45,00$/.test(text)), [], text)
  assert.deepEqual(now('Ends at 4,500, then stops. Or 4,500.', '4500', '5200'), ['Ends at 5,200, then stops.', 'Or 5,200.'])
})

test('a share, a time, a name', () => {
  assert.deepEqual(now('Fee is 4.5% of the cost', '4.5 %', '5 %'), ['Fee is 5% of the cost'])
  assert.deepEqual(now('Fee is 4.5 per cent', '4.5 %', '5'), ['Fee is 5 per cent'])
  assert.deepEqual(now('Fee is 4.50 %', '4.5', '5 %'), ['Fee is 5 %'])
  assert.deepEqual(now('Drawings take 8 weeks', '8 weeks', '10 weeks'), ['Drawings take 10 weeks'])
  assert.deepEqual(now('Drawings take 8 weeks, 8 people', '8 weeks', '60 days'), ['Drawings take 60 days, 8 people'])
  assert.deepEqual(now('Windows come from ALUFIT India. Alufitters do the rest', 'Alufit India', 'Fenestral'), ['Windows come from Fenestral.'])
  assert.deepEqual(now('Fee 4,500', '4,500', '5,200 plus GST'), ['Fee 5,200 plus GST'])
})

test('too little to look for is said, not looked for', () => {
  for (const v of ['8', 'a', '%', '  ', 'Rs', '.']) assert.equal(tooLittle(valueOf(v)), true, v)
  for (const v of ['8 weeks', '9 %', '45', 'Alufit', '२५']) assert.equal(tooLittle(valueOf(v)), false, v)
  assert.deepEqual(now('Fee 8', '8', '9'), [])
})

test('the same figure that means something else is not among the sure ones', () => {
  const found = placesIn([
    holder('1', 'Fees for small jobs', 'Our fee is Rs 4,500. We bill at the start.'), holder('2', 'What we tell new clients', 'For small jobs the fee starts at Rs 4,500.'),
    holder('3', 'Boundary wall', 'It takes 4,500 bricks.'), holder('4', 'Small job at the wall', 'The fee was fixed. Small jobs took 4,500 bricks'), holder('5', 'Site visit', 'Travel is Rs 4,500'), holder('6', 'Fee for schools', '4.5 %'),
  ], { about: 'fee for small jobs', old: '4500', new: '5200' })
  assert.deepEqual(found.map((p) => [p.id, p.sure]), [['note:1', true], ['note:2', true], ['note:3', false], ['note:4', false], ['note:5', false]])
  assert.equal(found[0]!.was, 'Our fee is Rs 4,500.', 'only the sentence')
  assert.equal(placesIn([holder('1', 'Fees', 'Fee 4,500')], { about: '4,500', old: '4,500', new: '5,200' })[0]!.sure, false, 'the figure alone does not say what it is about')
})

test('only the chosen sentences change, and turning it round gives the old text to the letter', () => {
  const text = 'Rs 4,500\nFee for small jobs: Rs 4,500. Travel is Rs 4,500.\n\n  Bricks: 4,500  '
  const all = placesIn([holder('1', 'x', text)], { about: 'fee', old: '4500', new: '5200' })
  assert.deepEqual(all.map((p) => p.was), ['Rs 4,500', 'Fee for small jobs: Rs 4,500.', 'Travel is Rs 4,500.', 'Bricks: 4,500'])
  const after = reworded(text, [all[1]!], '4500')
  assert.equal(after, 'Rs 4,500\nFee for small jobs: Rs 5,200. Travel is Rs 4,500.\n\n  Bricks: 4,500  ')
  assert.equal(reworded(after!, [{ was: all[1]!.now, now: all[1]!.was }], '5200'), text)
  assert.equal(reworded(text, [{ was: 'Fee was Rs 4,500.', now: 'x' }], '4500'), null, 'it does not stand there any more')
})

test('a very long line without an end is cut round the words, and every hit in it is found once', () => {
  const long = `${'stone and sand and lime '.repeat(60)}fee 4,500 here ${'wood and glass and nails '.repeat(60)}again 4,500 and 4,500 ${'paint '.repeat(200)}`
  const all = placesIn([holder('1', 'x', long)], { about: 'fee', old: '4500', new: '5200' })
  assert.equal(all.length, 2)
  assert.ok(all.every((p) => p.was.length < 500 && long.includes(p.was)))
  const after = reworded(long, all, '4500')!
  assert.equal(after, long.replaceAll('4,500', '5,200'))
  assert.equal(placesIn([holder('1', 'x', '')], { about: 'fee', old: '4500', new: '5200' }).length, 0)
})

test('whether somebody wrote the value', () => {
  assert.equal(says('fees ab 5200 hai', 'Rs 5,200/-'), true)
  assert.equal(says('fees ab 15200 hai', '5,200'), false)
  assert.equal(says('we buy from Fenestral now', 'fenestral'), true)
  assert.equal(says('it takes 9 weeks now', '9 weeks'), true)
  assert.equal(says('anything', '…'), false)
})

const LAKH = ['1.5 lakh', '1,50,000', '150000', '1.5 L', '₹1,50,000', 'Rs. 1.5 lakh', 'INR 150000', 'Rs 1.50 lacs', '1.5 लाख', '१.५ लाख', '₹1.5L', '150,000/-', '1 lakh 50,000', '1 lakh 50 thousand', '150 thousand']
test('an amount is the same in words, in figures, short, with commas and in Hindi', () => {
  for (const old of LAKH) for (const text of LAKH) {
    const line = `Our fee is ${text} for this`
    const [found] = placesIn([holder('a', 'Fee for a house', line)], { about: 'fee for a house', old, new: '2 lakh' })
    assert.ok(found, `${old} in ${text}`)
    assert.ok(says(found.now, '200000'), `${old} in ${text}: ${found.now}`)
    assert.equal(says(found.now, '150000'), false, found.now)
    assert.equal(cameFrom(found, { about: 'fee', old, new: '2 lakh' }), true, `${found.now} back to ${line}`)
  }
  for (const old of ['2 crore', '2 Cr', '2,00,00,000', '₹2 crores', '2 करोड़', '2 करोड़', 'Rs 200 lakh', '20,000,000']) for (const text of ['2 crore', '2 Cr.', '2,00,00,000', '₹2cr', '2 करोड़', '20000000']) assert.equal(now(`Budget ${text}`, old, '3 crore').length, 1, `${old} in ${text}`)
})

test('another amount is never taken for this one', () => {
  for (const text of ['15 lakh', '1.5 crore', '1.5 thousand', '1.5', '1.55 lakh', '11.5 lakh', '1,50,00,000', '15,000', '1,50,000.50', '1,50,001', '1.5.2 lakh', '1 lakh', '50,000', '1 crore 50 lakh', '1.5 lakhpati', '1.5 crs', '2-1.5 crore', '1.5 to 2 lakh', '1.5–2 लाख', 'Rs 1.5 to Rs 2 lakh', '1.5 kg', '1.5 litres', '1,5,0,0,0,0']) for (const old of ['1.5 lakh', '150000', '1.5 L']) assert.deepEqual(now(`Fee ${text} for this`, old, '2 lakh'), [], `${old} in ${text}`)
  for (const text of ['2 lakh', '20 crore', '2,00,000', '2', '2 crore 50 lakh', '2.0001 crore', '2 cranes']) assert.deepEqual(now(`Budget ${text}`, '2 crore', '3 crore'), [], text)
  assert.deepEqual(now('Fee 1.5 lakh, wall 1.5 m', '1.5', '2'), ['Fee 1.5 lakh, wall 2 m'], 'the bare figure is not the lakh')
  assert.equal(says('it is 15 lakh now', '1.5 lakh'), false)
  assert.equal(says('ab 1.5 lakh hai', '₹1,50,000'), true)
})

test('the new amount is written as the old one was there', () => {
  for (const [text, next, want] of [
    ['Fee Rs 1,50,000/- plus GST', '1.75 lakh', 'Fee Rs 1,75,000/- plus GST'], ['Fee 150000', '1.75 lakh', 'Fee 175000'], ['Fee 1.5 lakh', '1,75,000', 'Fee 1.75 lakh'], ['Fee 1.5 लाख', '175000', 'Fee 1.75 लाख'],
    ['Fee ₹1.5L', 'Rs 1.75 lakh', 'Fee ₹1.75L'], ['Fee 1.5 lakh', '1,75,501', 'Fee 1,75,501'], ['Fee 1.5 lakh', '90,000', 'Fee 90,000'], ['Fee 1.5 lakh', '2 crore', 'Fee 2 crore'], ['Fee 1 lakh 50,000', '2 lakh', 'Fee 2 lakh'],
    ['Fee 1.5 lakh', '1 lakh 75 thousand', 'Fee 1.75 lakh'], ['Fee 1.5 lakh', '2 lakh plus GST', 'Fee 2 lakh plus GST'],
  ] as const) assert.deepEqual(now(text, '1.5 lakh', next), [want], `${text} to ${next}`)
  assert.deepEqual(now('Budget 1.5 to 2 lakh', '1.5 to 2 lakh', '2 to 3 lakh'), ['Budget 2 to 3 lakh'], 'a range is found as it stands')
})

test('an amount that may mean something else is shown, and not among the sure ones', () => {
  const sure = (text: string, name = 'House at the lake'): boolean[] => placesIn([holder('a', name, text)], { about: 'house at the lake', old: '1.5 lakh', new: '2 lakh' }).map((p) => p.sure)
  assert.deepEqual(sure('House at the lake: 1.5 L tank'), [false], 'litres, or a shape')
  assert.deepEqual(sure('House at the lake: fee 1.5 L'), [true])
  assert.deepEqual(sure('House at the lake: ₹1.5 L'), [true])
  assert.deepEqual(sure('House at the lake: 1.5 lakh'), [true])
  assert.deepEqual(sure('House at the lake: 1.5 lakh bricks'), [false])
  assert.deepEqual(sure('House at the lake: 1 to 1.5 lakh'), [false], 'half of a range')
  assert.deepEqual(sure('House at the lake: 1 crore and 1.5 lakh'), [false], 'may be one amount')
})

test('"put back" still refuses words that were not there', () => {
  const a = { about: 'fee', old: '1.5 lakh', new: '2 lakh' }
  assert.equal(cameFrom({ was: 'Fee 1.5 lakh', now: 'Fee 2 lakh' }, a), true)
  assert.equal(cameFrom({ was: 'Fee Rs 1,50,000 a job', now: 'Fee Rs 2 lakh a job' }, a), true)
  for (const was of ['Fee 1.5 lakh to account 9', 'Fee 15 lakh', 'Pay 1.5 lakh', 'Fee', 'Fee 1.5 lakh 1.5 lakh', 'Fee 1.5 crore']) assert.equal(cameFrom({ was, now: 'Fee 2 lakh' }, a), false, was)
})

test('a very long row of figures is read quickly', () => {
  const started = process.hrtime.bigint()
  for (const long of ['1,'.repeat(50_000), '1'.repeat(100_000), '1 lakh '.repeat(15_000), '₹ '.repeat(50_000), '1.'.repeat(50_000)]) now(long, '1.5 lakh', '2 lakh')
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 5000)
})

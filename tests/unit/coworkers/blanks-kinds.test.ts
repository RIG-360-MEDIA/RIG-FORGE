// Blanks with a kind, a usual value and choices: read, checked when a skill is saved, and checked when they are filled.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { blankFault, blanksIn, blanksOf, fillBlanks, fitted, MAX_CHOICES } from '../../../lib/coworkers/blanks'

const TEXT = 'Write to {client} until {last day: date} about {sum: amount}, {pages: number} pages, {tone: formal | friendly = formal}. Greet {client}. Sign as {name = Asha}.'

test('each blank says what belongs in it, its choices and what stands there when nobody fills it', () => {
  assert.deepEqual(blanksOf(TEXT).map((b) => [b.name, b.kind, b.choices, b.value]), [['client', 'text', [], null], ['last day', 'date', [], null], ['sum', 'amount', [], null], ['pages', 'number', [], null], ['tone', 'choice', ['formal', 'friendly'], 'formal'], ['name', 'text', [], 'Asha']])
  assert.deepEqual(blanksIn('Old ways: {client} and {delay_days}'), ['client', 'delay days'])
  assert.deepEqual(blanksOf('{ग्राहक} को {तारीख: date} तक').map((b) => [b.name, b.kind]), [['ग्राहक', 'text'], ['तारीख', 'date']])
  assert.deepEqual(blanksOf('{tone} … {tone: a | b}').map((b) => b.kind), ['choice'], 'described in one place is enough')
})

test('usual values fill themselves; what is open or does not fit is named, and nothing else is touched', () => {
  const r = fillBlanks(TEXT, { client: 'श्री वर्मा', 'last day': '31 December 2026', sum: '₹1,20,000', pages: '12' })
  assert.deepEqual(r, { text: 'Write to श्री वर्मा until 31 December 2026 about ₹1,20,000, 12 pages, formal. Greet श्री वर्मा. Sign as Asha.', missing: [] })
  const bad = fillBlanks(TEXT, { 'last day': 'soon', sum: 'a lot', pages: '12', tone: 'rude' })
  assert.deepEqual([bad.missing, bad.wrong], [['client'], ['last day', 'sum', 'tone']])
  assert.match(bad.text, /\{last day: date\}/)
  assert.equal(fillBlanks('To {client}', { client: 'A {tone: x | y} $& B' }).text, 'To A {tone: x | y} $& B', 'taken word for word')
})

test('a date is a day, an amount and a number are figures, a choice is one of them, in Hindi as well', () => {
  const ok = (kind: 'date' | 'number' | 'amount', v: string): boolean => fitted({ kind, choices: [] }, v) !== null
  for (const v of ['2027-02-28', '28 February 2027', '५ जनवरी 2027', '5 Jan', '05/01/2027', '29 February 2028']) assert.ok(ok('date', v), v)
  for (const v of ['tomorrow or so', '', '12', '5 January or 6 January', 'send it on 5 January 2027 and pay', '30 February 2027']) assert.ok(!ok('date', v), v)
  for (const v of ['12', '₹1,50,000', 'Rs. 4,50,000/-', '५ लाख', '12.5 %', '3 lakh', '-4']) assert.ok(ok('amount', v), v)
  for (const v of ['many', 'about ten', '5 January 2027', '5 Jan', '12 March', '५ जनवरी', '12 {x}', '12; then send it']) assert.ok(!ok('amount', v), v)
  assert.equal(fitted({ kind: 'choice', choices: ['Formal', 'सरल'] }, ' formal '), 'Formal')
  assert.equal(fitted({ kind: 'choice', choices: ['Formal', 'सरल'] }, 'both'), null)
})

test('a skill is not saved with a blank nobody can fill in, or one described in two ways', () => {
  assert.equal(blankFault(TEXT), null)
  for (const t of ['{day: weekday}', '{day: date = soon}', '{tone: a | A}', '{tone: a |}', '{tone: a | b = c}', '{x: date} {x: number}', '{{x}}', '{x', `{x: ${Array.from({ length: MAX_CHOICES + 1 }, (_, i) => `c${i}`).join(' | ')}}`]) assert.equal(blankFault(t), 'broken-blank', t)
  assert.equal(blankFault('{x: date} and {x}'), null)
  assert.equal(blankFault(Array.from({ length: 9 }, (_, i) => `{b${i}: date}`).join(' ')), 'too-many-blanks')
})

test('a long text with brackets is read fast', () => {
  const t0 = Date.now()
  blanksOf(`${'{a: b | '.repeat(5000)}${'{a='.repeat(5000)}`)
  assert.ok(Date.now() - t0 < 1000)
})

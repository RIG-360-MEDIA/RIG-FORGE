// RC4 (9 Dec 2026): an answer never claims a document lacks something; it can only say the passages do not show it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ABSENCE_REPLACEMENT, absenceClaims, isAbsenceClaim, withoutAbsenceClaims } from '../../../lib/rag/v2/absence'

test('claims about a document lacking something are found', () => {
  for (const s of [
    'The 2008 edition has no such row.',
    'The 2011 bye-laws do not specify a front setback for this plot size.',
    'NBC does not prescribe a limit for this.',
    'This requirement is not specified in the 2008 bylaws.',
    'There is no such provision in the notification.',
    'The table has no separate entry for plots above 500 sq m.',
    '2008 के बायलॉज़ में ऐसी कोई पंक्ति नहीं है।',
  ]) assert.ok(isAbsenceClaim(s), s)
})

test('statements about the passages, and negative rules, are kept', () => {
  for (const s of [
    'The passages shown do not give the rear setback for this case.',
    'The passages provided do not explicitly state that the walls must take the load [1].',
    'A basement used for parking is not counted in FAR [2].',
    'Stilt parking does not count towards the height limit [1].',
    'The FAR is 2.0 for plots up to 300 sq m [1].',
  ]) assert.ok(!isAbsenceClaim(s), s)
})

test('withoutAbsenceClaims replaces only the claim, keeps the rest and list markers', () => {
  const text = '**Answer**\nThe FAR is 1.75 [1]. The 2008 edition has no such row.\n- The 2011 bye-laws do not specify it.\n- Coverage 60% [2].'
  const out = withoutAbsenceClaims(text)
  assert.equal(out.replaced, 2)
  assert.ok(out.text.includes('The FAR is 1.75 [1].'))
  assert.ok(out.text.includes(`- ${ABSENCE_REPLACEMENT}`))
  assert.ok(out.text.includes('- Coverage 60% [2].'))
  assert.ok(!/no such row|do not specify/.test(out.text))
  assert.deepEqual(absenceClaims('Fine [1]. The code does not mention it.'), ['The code does not mention it.'])
})

// Red team 9 Dec (MINOR): rules that are negative in content, and tables.
test('a negative rule with "it" or "they" as subject is not an absence claim', () => {
  for (const s of ['It does not include the stilt floor in FAR [1].', 'They do not have to provide a second staircase below 15 m [2].', 'It does not cover the mumty and lift room [1].'])
    assert.equal(isAbsenceClaim(s), false, s)
  assert.equal(isAbsenceClaim('The 2008 edition does not specify a setback for this plot size.'), true)
})

test('absence claims in a table cell are replaced in the cell; the table keeps its columns', () => {
  const table = '| Document | FAR |\n|---|---|\n| Bye-laws 2008 | The 2008 edition has no such row |\n| Bye-laws 2025 | 1.75 [1] |'
  const { text, replaced } = withoutAbsenceClaims(table)
  assert.equal(replaced, 1)
  const lines = text.split('\n')
  assert.equal(lines.length, 4)
  for (const l of lines) assert.equal((l.match(/\|/g) ?? []).length, 3, l)
  assert.match(lines[2]!, /\| Bye-laws 2008 \| Not in the passages searched \|/)
  assert.equal(lines[3], '| Bye-laws 2025 | 1.75 [1] |')
})

// Independent review 9 Dec (MINOR 7).
test('a document-subject rule ("does not include projections") is kept; only the absence clause of a mixed sentence goes', () => {
  assert.equal(isAbsenceClaim('The setback as per the code does not include projections up to 0.75 m [2].'), false)
  assert.equal(isAbsenceClaim('The 2008 edition does not include such a row.'), true)
  assert.equal(isAbsenceClaim('The table does not contain any figure for 400 sq m.'), true)
  const { text } = withoutAbsenceClaims('The 2008 edition does not specify FAR; the 2016 edition gives 2.0 [1].')
  assert.match(text, /the 2016 edition gives 2\.0 \[1\]/)
  assert.ok(!/does not specify/.test(text))
})

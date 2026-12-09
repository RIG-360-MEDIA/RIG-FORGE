// RC4 (9 Dec 2026): an answer never claims a document lacks something; it can only say the passages do not show it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ABSENCE_REPLACEMENT, absenceClaims, isAbsenceClaim, withoutAbsenceClaims } from '../../lib/rag/absence'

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

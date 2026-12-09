import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  bestMatch, contentTokens, questionKey, cosine, lexicalSimilarity, normalise, numbersIn, reviewDate, scopeAllows,
  staleReasons, thresholdsFromEnv, validateShelfInput, type ShelfCandidate,
} from '../../lib/shelf/match'

const entry = (over: Partial<ShelfCandidate> = {}): ShelfCandidate => ({
  id: 'e1',
  question: 'What is the front setback for a residential plot of 500 sq m in Uttarakhand?',
  aliases: [],
  state: 'Uttarakhand',
  ...over,
})

test('numbers carry their units and ignore formatting', () => {
  assert.deepEqual(numbersIn('plot of 500 sq m on a 12m road'), ['500sqm', '12m'])
  assert.deepEqual(numbersIn('plot of 500 sq. m on a 12 metre road'), ['500sqm', '12m'])
  assert.deepEqual(numbersIn('1,000 sqft and 2.50 m'), ['1000sqft', '2.5m'])
  assert.deepEqual(numbersIn('G+3 floors, 15%'), ['3storey', '15%'])
})

test('normalise keeps Devanagari and decimals, drops punctuation', () => {
  assert.equal(normalise('भवन की ऊंचाई? 12.5 m!'), 'भवन की ऊंचाई 12.5 m')
  assert.equal(normalise('Setback (front), U.K.'), 'setback front u k')
})

test('content words drop function words and units, stem plurals', () => {
  assert.deepEqual([...contentTokens('What are the setbacks for plots?')].sort(), ['plot', 'setback'])
})

test('lexical similarity: paraphrase high, different topic low', () => {
  assert.ok(lexicalSimilarity('front setback residential plot Uttarakhand', 'Uttarakhand residential plot: front setback?') > 0.95)
  assert.ok(lexicalSimilarity('front setback residential plot Uttarakhand', 'parking requirement for hotels in Uttarakhand') < 0.4)
  assert.equal(lexicalSimilarity('the of', 'a an'), 0)
})

test('cosine handles mismatched and zero vectors', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1)
  assert.equal(cosine([1, 0], [0, 1]), 0)
  assert.equal(cosine([1, 0], [1, 0, 0]), 0)
  assert.equal(cosine([0, 0], [0, 0]), 0)
})

test('scope: chosen state, central tab, all states', () => {
  assert.equal(scopeAllows('Uttarakhand', { state: 'Uttarakhand' }, 'x'), true)
  assert.equal(scopeAllows('Uttarakhand', { state: 'Haryana' }, 'x'), false)
  assert.equal(scopeAllows(null, { area: 'central' }, 'x'), true)
  assert.equal(scopeAllows('Uttarakhand', { area: 'central' }, 'x'), false)
  assert.equal(scopeAllows(null, { state: 'Uttarakhand' }, 'x'), false)
  // All states: only when the question names the state.
  assert.equal(scopeAllows('Uttarakhand', {}, 'setback in Uttarakhand for 500 sq m'), true)
  assert.equal(scopeAllows('Uttarakhand', {}, 'setback for 500 sq m'), false)
})

test('the same question with filler, case and unit spelling changed is exact', () => {
  for (const q of [
    'what is the front setback for a residential plot of 500 sqm in uttarakhand',
    'Please tell me: front setback, residential plot, 500 sq. m, Uttarakhand?',
    'Front setback for residential plot of 500 sq m in Uttarakhand',
  ]) {
    const m = bestMatch(q, { state: 'Uttarakhand' }, [entry()], null)
    assert.equal(m?.kind, 'exact', q)
  }
})

test('the same question reordered is related, not exact', () => {
  const m = bestMatch('Uttarakhand: residential plot 500 sqm, front setback?', { state: 'Uttarakhand' }, [entry()], null)
  assert.equal(m?.kind, 'related')
})

// Real pairs from the 695-question gold set where meaning vectors scored 0.91-0.97
// and word overlap up to 0.92, yet the expected answers differ. None may be exact.
const GOLD_PAIRS: Array<[string, string, string]> = [
  ['Uttar Pradesh', 'Shop / commercial unit in the built-up (old city) area of Kanpur on a 10 m road: what base and max FAR?', 'Primary school on a 10 m road in a non-built-up area (UP development authority): base and max FAR?'],
  ['Uttarakhand', 'Change of land use from residential to commercial in Uttarakhand - fee?', 'How much is the land use change fee to residential in Uttarakhand?'],
  ['Uttarakhand', 'Change of land use from residential to commercial in Uttarakhand - fee?', 'Change of land use from commercial to residential in Uttarakhand - fee?'],
  ['Maharashtra', 'From what building height is a lift compulsory in Maharashtra?', 'What is the maximum building height in Maharashtra?'],
  ['Uttar Pradesh', 'Hotel in a built-up area on a 20 m road under LDA: base FAR and maximum FAR?', 'Group housing in a built-up area on a 20 m road: how much of the max FAR comes from purchasable and premium purchasable FAR?'],
]

test('gold pairs with different answers are never served as exact', () => {
  for (const [state, a, b] of GOLD_PAIRS) {
    const m = bestMatch(a, { state }, [entry({ question: b, state })], [1, 0])
    assert.notEqual(m?.kind, 'exact', `${a}  <-  ${b}`)
    // even with identical meaning vectors
  }
})

test('question key keeps direction and negation words', () => {
  assert.notEqual(questionKey('land use change from residential to commercial'), questionKey('land use change from commercial to residential'))
  assert.notEqual(questionKey('setback with basement'), questionKey('setback without basement'))
  assert.equal(questionKey('What is the FAR for 12 m road?'), questionKey('far 12m road'))
})

test('never serves a question with different numbers', () => {
  assert.equal(bestMatch('What is the front setback for a residential plot of 750 sq m in Uttarakhand?', { state: 'Uttarakhand' }, [entry()], null), null)
  assert.equal(bestMatch('What is the front setback for a residential plot in Uttarakhand?', { state: 'Uttarakhand' }, [entry()], null), null)
  assert.equal(bestMatch('What is the front setback for a residential plot of 500 sq ft in Uttarakhand?', { state: 'Uttarakhand' }, [entry()], null), null)
})

test('never serves a different topic or a different state', () => {
  assert.notEqual(bestMatch('What is the rear setback for a commercial plot of 500 sq m in Uttarakhand?', { state: 'Uttarakhand' }, [entry()], null)?.kind, 'exact')
  assert.equal(bestMatch('How many parking spaces for a hotel of 500 sq m in Uttarakhand?', { state: 'Uttarakhand' }, [entry()], null), null)
  assert.equal(bestMatch('What is the front setback for a residential plot of 500 sq m in Uttarakhand?', { state: 'Haryana' }, [entry()], null), null)
})

test('aliases match, with their own numbers', () => {
  const e = entry({ aliases: ['UK bylaws 500 sq m house front margin'] })
  const m = bestMatch('UK bylaws: 500 sq m house front margin?', { state: 'Uttarakhand' }, [e], null)
  assert.equal(m?.kind, 'exact')
  assert.equal(m!.matchedOn, 'UK bylaws 500 sq m house front margin')
})

test('embedding helps a paraphrase but cannot override wording or numbers', () => {
  const v = [0.6, 0.8]
  const e = entry({ embedding: v })
  // Near vector + moderate wording overlap: served.
  const para = 'Uttarakhand residential 500 sq m plot: how much open space in front?'
  assert.ok(lexicalSimilarity(para, e.question) < 0.8)
  assert.equal(bestMatch(para, { state: 'Uttarakhand' }, [e], [0.6, 0.8])?.kind, 'related')
  // Same vector, unrelated wording: refused.
  assert.equal(bestMatch('Uttarakhand 500 sq m hotel parking count', { state: 'Uttarakhand' }, [e], [0.6, 0.8]), null)
  // Same vector, different numbers: refused.
  assert.equal(bestMatch(para.replace('500', '600'), { state: 'Uttarakhand' }, [e], [0.6, 0.8]), null)
})

test('picks the best of several entries', () => {
  const a = entry({ id: 'a', question: 'front setback residential plot 500 sq m Uttarakhand' })
  const b = entry({ id: 'b', question: 'What is the front setback for a residential plot of 500 sq m in Uttarakhand?' })
  const m = bestMatch('What is the front setback for a residential plot of 500 sq m in Uttarakhand?', { state: 'Uttarakhand' }, [a, b], null)
  assert.ok(m)
  assert.equal(m!.score, 1)
})

test('thresholds from env: bad values fall back', () => {
  assert.deepEqual(thresholdsFromEnv({ SHELF_MIN_LEXICAL: '0.7', SHELF_MIN_COSINE: 'x', SHELF_MIN_LEXICAL_WITH_COSINE: '2' }), { lexicalOnly: 0.7, minCosine: 0.88, lexicalWithCosine: 0.4 })
})

test('stale when any cited document changes, or the review date passes', () => {
  const snap = [{ id: 'd1', version: 2, sha256: 'aa', status: 'in_force' }]
  const now = new Date('2026-12-09T00:00:00Z')
  assert.deepEqual(staleReasons(snap, snap, new Date('2027-01-01'), now), [])
  assert.equal(staleReasons(snap, [], null, now)[0].kind, 'document_missing')
  const changed = staleReasons(snap, [{ id: 'd1', version: 3, sha256: 'bb', status: 'superseded' }], null, now)
  assert.deepEqual(changed.map((r) => (r.kind === 'document_changed' ? r.field : r.kind)), ['version', 'sha256', 'status'])
  assert.equal(staleReasons(snap, snap, new Date('2026-12-01'), now)[0].kind, 'review_due')
  assert.equal(reviewDate(new Date('2026-01-01T00:00:00Z'), 10).toISOString().slice(0, 10), '2026-01-11')
})

test('input validation: citations with quotes are required', () => {
  const ok = validateShelfInput({
    question: 'Front setback for 500 sq m residential plot?', state: 'Uttarakhand',
    answer: 'Three metres, from Table 4 of the Uttarakhand bylaws 2011.',
    citations: [{ documentId: 'd1', page: 12, quote: 'Front setback 3.0 m' }, { documentId: 'd1', page: 13, quote: 'Side setback 1.5 m' }],
  })
  assert.ok('value' in ok)
  if ('value' in ok) { assert.deepEqual(ok.value.documentIds, ['d1']); assert.equal(ok.value.reviewDays, 182) }
  assert.ok('error' in validateShelfInput({ question: 'Front setback for 500 sq m plot?', answer: 'Three metres from the table.', citations: [] }))
  assert.ok('error' in validateShelfInput({ question: 'Front setback for 500 sq m plot?', answer: 'Three metres from the table.', citations: [{ documentId: 'd1', quote: '' }] }))
  assert.ok('error' in validateShelfInput({ question: 'Front setback for 500 sq m plot?', answer: 'Three metres from the table.', citations: [{ documentId: 'd1', page: 0, quote: 'Front 3 m' }] }))
  const badAlias = validateShelfInput({ question: 'Front setback for 500 sq m plot?', aliases: ['front setback 600 sq m plot'], answer: 'Three metres from the table.', citations: [{ documentId: 'd1', quote: 'Front 3 m' }] })
  assert.ok('error' in badAlias && /different numbers/.test(badAlias.error))
})

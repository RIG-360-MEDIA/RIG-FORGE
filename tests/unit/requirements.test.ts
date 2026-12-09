// Gap D7: requirement check before a numeric bylaw answer; one clarifying question naming what is missing.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { analyzeQuery, withoutFalseFriends } from '../../lib/rag/query-match'
import { checkRequirements, clarifyingQuestion, isNumericBylawQuestion, stateNotIndexedMessage } from '../../lib/rag/requirements'

const check = (q: string, state: string | null = null) => checkRequirements(q, analyzeQuery(q), state)

test('D7: a complete numeric question needs nothing', () => {
  assert.deepEqual(check('FAR for a 200 sq m residential plot', 'Uttarakhand').missing, [])
  assert.deepEqual(check('setback for 300 gaj commercial plot', 'Delhi').missing, [])
})

test('D7: missing parts are named in order: state, area, use', () => {
  assert.deepEqual(check('FAR for a residential plot').missing, ['state', 'area'])
  assert.deepEqual(check('What are the setback rules?').missing, ['state', 'area', 'use'])
  assert.deepEqual(check('FAR for 200 sq m plot', 'Uttarakhand').missing, ['use'])
  assert.deepEqual(check('ground coverage for a commercial plot', 'Uttar Pradesh').missing, ['area'])
})

test('D7: height can be keyed on road width instead of plot area', () => {
  assert.deepEqual(check('maximum height for a residential building on a 12 m road', 'Uttarakhand').missing, [])
})

test('D7: only numeric topics; definitions and non-numeric questions are not checked', () => {
  const q = (s: string) => isNumericBylawQuestion(s, analyzeQuery(s))
  assert.equal(q('what is FAR?'), false)
  assert.equal(q('how is FAR calculated'), false)
  assert.equal(q('meaning of setback'), false)
  assert.equal(q('minimum staircase width'), false)
  assert.equal(q('what does the NBC say about fire exits'), false)
  assert.equal(q('FAR for a residential plot'), true)
  assert.equal(q('parking for a hotel'), true)
  assert.deepEqual(check('minimum staircase width').missing, [])
})

test('D7: national codes and waivers need no state / size / use', () => {
  assert.ok(!check('parking for a 2000 sq m hotel as per NBC').missing.includes('state'))
  assert.ok(!check('FAR for 200 sq m residential plot in all states').missing.includes('state'))
  assert.ok(!check('FAR for residential plots, any plot size', 'Uttarakhand').missing.includes('area'))
  assert.ok(!check('FAR for 200 sq m plot, any use', 'Uttarakhand').missing.includes('use'))
})

test('D7: a comparison of several states needs no single state', () => {
  const q = 'compare FAR for 200 sq m residential in Delhi and UP'
  assert.deepEqual(checkRequirements(q, analyzeQuery(q), null, true).missing, [])
})

test('D7: a regional unit is not converted silently: the area is asked for in sq m or sq ft', () => {
  const q = 'FAR for a 2 bigha residential plot'
  const c = check(q, 'Uttarakhand')
  assert.deepEqual(c.missing, ['area'])
  assert.equal(c.regionalUnit?.unit, 'bigha')
  const text = clarifyingQuestion(q, analyzeQuery(q), c)
  assert.match(text, /sq m or sq ft/)
  assert.match(text, /2 bigha/)
})

test('D7: one English question naming exactly what is missing', () => {
  const q = 'FAR for a residential plot'
  const text = clarifyingQuestion(q, analyzeQuery(q), check(q))
  assert.equal(text, 'To give the FAR from the right bylaws, could you tell me which state or city the plot is in and the plot area with its unit (for example 200 sq m)?')
  assert.equal((text.match(/\?/g) ?? []).length, 1)
  assert.doesNotMatch(text, /use of the building/)
})

test('D7: a Hindi question gets the clarifying question in Hindi', () => {
  const q = 'आवासीय भूखंड पर सेटबैक कितना होगा'
  const c = check(q)
  assert.deepEqual(c.missing, ['state', 'area'])
  const text = clarifyingQuestion(q, analyzeQuery(q), c)
  assert.match(text, /\p{Script=Devanagari}/u)
  assert.match(text, /राज्य या शहर/)
  assert.match(text, /क्षेत्रफल/)
  assert.doesNotMatch(text, /[A-Za-z]{4,}/)
})

test('D7: a state with no bylaws is named, with the states that have them', () => {
  const en = stateNotIndexedMessage('FAR in Kerala for 200 sq m', 'Kerala', ['Uttar Pradesh', 'Uttarakhand'])
  assert.match(en, /no Kerala bylaws/)
  assert.match(en, /Uttar Pradesh, Uttarakhand/)
  assert.match(stateNotIndexedMessage('केरल में एफ.ए.आर.', 'Kerala', []), /केरल|Kerala/)
})

// 9 Dec 2026 baseline (710 items): questions misread by the query analyser,
// whose topic and use then filtered out every passage that answers them.
test('analyzeQuery: "how far" / "far from" is a distance, not FAR', () => {
  assert.deepEqual(analyzeQuery('How far from an airport must a slaughter house be kept as per the National Building Code?').topics, [])
  assert.deepEqual(analyzeQuery('Fully sprinklered office building: how far can the travel distance to an exit go?').topics, [])
  assert.ok(!analyzeQuery('Keep it as far as possible from the road').topics.includes('far'))
  assert.deepEqual(analyzeQuery('What is the far for a 200 sq m residential plot?').topics, ['far'])
  assert.deepEqual(analyzeQuery('FAR and ground coverage for 300 sqm').topics.sort(), ['coverage', 'far'])
})

test('analyzeQuery: a slaughter house, ware house or pump house is not a residential use', () => {
  for (const q of ['How far from an airport must a slaughter house be kept?', 'Setback for a ware house on 1000 sq m', 'Height of a pump house'])
    assert.ok(!analyzeQuery(q).uses.includes('residential'), q)
  assert.ok(analyzeQuery('Setback for a house on 200 sq m').uses.includes('residential'))
})

// Red team 9 Dec (MAJOR 4): FAR itself must survive the distance blanking.
test('analyzeQuery: FAR questions that contain "as far", "far from", "this far" or "how far" keep FAR', () => {
  for (const q of [
    'Is a basement counted as FAR?',
    'FAR from the 2025 MDDA bye-laws for a 300 sq m residential plot',
    'Can the FAR go up from 1.5 to 2 with TDR?',
    'Increase the FAR from 1.5 to 2: is it allowed?',
    'Does this FAR include the basement?',
    'How FAR is calculated for a stilt floor?',
  ]) assert.ok(analyzeQuery(q).topics.includes('far'), q)
})

test('analyzeQuery: distances stay distances', () => {
  for (const q of ['How far should a petrol pump be from a school?', 'Slaughter house: far away from the aerodrome?', 'How far apart must two exits be?', 'far from the boundary wall'])
    assert.ok(!analyzeQuery(q).topics.includes('far'), q)
})

test('analyzeQuery: blanking "far from" keeps the place word (a road stays a road)', () => {
  assert.equal(withoutFalseFriends('far from the road'), ' '.repeat(9) + 'the road')
})

// Independent review 9 Dec (MAJOR 2, 3).
test('analyzeQuery: "How FAR is computed from the plot area" keeps FAR; a warehouse stays industrial', () => {
  assert.ok(analyzeQuery('How FAR is computed from the plot area for a 300 sq m residential plot?').topics.includes('far'))
  assert.ok(analyzeQuery('How FAR is calculated within 500 metres of the metro?').topics.includes('far'))
  assert.deepEqual(analyzeQuery('Setback for a warehouse on a 1000 sq m plot').uses, ['industrial'])
  assert.deepEqual(analyzeQuery('Setback for a ware house on a 1000 sq m plot').uses, ['industrial'])
  assert.ok(!analyzeQuery('Setback for a ware house on a 1000 sq m plot').uses.includes('residential'))
})

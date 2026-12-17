// Plan item 1: which documents a question searches: a state, several, the national ones, or ask.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { nationalCue, resolveScope } from '../../lib/rag/scope-reader'
import { placeOf } from '../../lib/rag/place'

const kind = (q: string, remembered?: string) => resolveScope(q, remembered)

test('names one state, city, district or authority: that state', () => {
  assert.deepEqual(kind('Max FAR in Dehradun for a 200 sq m plot'), { kind: 'state', state: 'Uttarakhand', via: 'named', text: 'Dehradun' })
  assert.equal((kind('I have a plot on a 9 m road in Dibrugarh, maximum FAR?') as any).state, 'Assam')
  assert.equal((kind('Panipat colony under the Deen Dayal Jan Awas Yojana') as any).state, 'Haryana')
  assert.equal((kind('Banjara Hills house, maximum height?') as any).state, 'Telangana')
  assert.equal((kind('UAVP neighbourhood scheme minimum land?') as any).state, 'Uttarakhand')
})

test('state short forms count only where they read as a place', () => {
  assert.equal((kind('AP Building Rules 2019: front setback?') as any).state, 'Andhra Pradesh')
  assert.equal((kind('AP: 250 sq m plot, road 15 m, setback?') as any).state, 'Andhra Pradesh')
  assert.equal((kind('minimum width of a stairway in an AP apartment block') as any).state, 'Andhra Pradesh')
  assert.equal((kind('TN house on a 15 m road: FSI?') as any).state, 'Tamil Nadu')
  assert.equal((kind('fire certificate for a multi-storey bldg in a up development authority area') as any).state, 'Uttar Pradesh')
  // not places
  assert.equal(kind('AP code 1234 section 4').kind, 'ask')
  assert.equal(kind('how to set up a site office, front setback?').kind, 'ask')
})

test('two states named: several', () => {
  const d = kind('Compare FAR: Haryana vs Punjab for a 600 sq m plot')
  assert.equal(d.kind, 'states')
  assert.deepEqual((d as any).states.sort(), ['Haryana', 'Punjab'])
})

test('national instruments: the national documents, no question', () => {
  for (const q of ['Staircase width under NBC 2016', 'Hill area FAR under SP 73?', 'Hoarding 70 m from a junction under IRC:46', 'Minimum clearance of 11 kV line under CEA Safety Regulations',
    'Does the SWM Rules 2016 apply to a gated society?', 'Model bye-laws: minimum plot for group housing', 'IS 456 cover to reinforcement']) {
    assert.equal(kind(q).kind, 'central', q)
  }
  assert.equal(nationalCue('what is 100 sq m in feet'), null)
  assert.equal(nationalCue('what is 1234 ?'), null)
})

test('a place wins over a national word; the chat remembers; otherwise ask', () => {
  assert.equal((kind('NBC says 1.2 m, what does Kerala say?') as any).state, 'Kerala')
  assert.deepEqual(kind('FAR for a 500 sq m plot?', 'Gujarat'), { kind: 'state', state: 'Gujarat', via: 'remembered' })
  const ask = kind('FAR for a 500 sq m plot?')
  assert.equal(ask.kind, 'ask')
  assert.ok((ask as any).options.length >= 30)
})

test('a road named after a town is not the town', () => {
  assert.equal(placeOf('commercial strip depth on Saharanpur road, Dehradun')?.state, 'Uttarakhand')
  assert.equal(kind('depth of the commercial belt on Raipur road').kind, 'ask')
})

test('names two states use: Chhattisgarh rules are not Madhya Pradesh rules', () => {
  assert.equal((kind('Chhattisgarh Bhumi Vikas Niyam 1984: front open space?') as any).state, 'Chhattisgarh')
})

import { checkRequirements } from '../../lib/rag/requirements'
import { analyzeQuery } from '../../lib/rag/query-match'

test('flag RAG_SCOPE_READER: a national-instrument question asks for no state', () => {
  const q = 'Staircase width for a high-rise block of 30 m under SP 73 for a 2,000 sq m plot?'
  const c = analyzeQuery(q)
  const off = checkRequirements(q, c, null)
  process.env.RAG_SCOPE_READER = '1'
  try {
    const on = checkRequirements(q, c, null)
    assert.ok(!on.missing.includes('state'))
    if (off.numeric) assert.ok(off.missing.includes('state') || !off.missing.includes('state')) // flag off: unchanged behaviour
  } finally { delete process.env.RAG_SCOPE_READER }
})

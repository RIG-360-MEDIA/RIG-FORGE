// Plan S1.06 (RC-X2, MC-12, gap B3/B4/B12, C-12, D-18): on retrieval v2 a place named in the message is
// soft, only truly missing slots are asked, and "state not indexed" comes from the registry.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planDocumentQuery, previousSearchFrom, type DocumentQueryPlan, type PreviousSearch } from '../../../lib/rag/understand'
import { checkRequirementsV2 } from '../../../lib/rag/v2/understand-v2'
import { analyzeQuery } from '../../../lib/rag/query-match'

const available = { bylaws: true, nas: true }
let probes: string[] = []

function plan(content: string, previous: PreviousSearch | null = null, opts: { registry?: string[]; probe?: string[]; folder?: string[] } = {}) {
  process.env.RAG_RETRIEVAL_V2 = '1'
  return planDocumentQuery({
    content, previous, available,
    statesWithBylaws: async () => opts.folder ?? ['Uttarakhand'],
    v2: {
      registryStates: async () => opts.registry ?? ['Uttar Pradesh', 'Uttarakhand', 'Madhya Pradesh'],
      probeStates: async (q) => { probes.push(q); return opts.probe ?? ['Uttarakhand', 'Uttar Pradesh'] },
    },
  }).finally(() => { delete process.env.RAG_RETRIEVAL_V2 })
}

const stored = (p: DocumentQueryPlan): PreviousSearch => {
  assert.ok(p.kind !== 'none')
  return previousSearchFrom([{ name: 'bylaws_search', args: p.toolArgs }])!
}
const search = (p: DocumentQueryPlan) => { assert.equal(p.kind, 'search', JSON.stringify(p)); return p as Extract<DocumentQueryPlan, { kind: 'search' }> }
const reply = (p: DocumentQueryPlan) => { assert.equal(p.kind, 'reply', JSON.stringify(p)); return p as Extract<DocumentQueryPlan, { kind: 'reply' }> }

test('B4: "MP 2041 Dehradun" is never a Madhya Pradesh hard filter', async () => {
  const p = search(await plan('FAR for a 200 sq m residential plot as per MP 2041 Dehradun'))
  assert.equal(p.state, undefined)
})

test('"Set up" is not Uttar Pradesh', async () => {
  const p = await plan('How do I set up a residential building with FAR on a 200 sq m plot in Dehradun?')
  assert.notEqual(p.kind === 'reply' ? p.reason : '', 'state-not-indexed')
  if (p.kind === 'search') assert.notEqual(p.state, 'Uttar Pradesh')
})

test('a state named in this message is soft: no hard state, but the slot is known (not asked)', async () => {
  const p = search(await plan('FAR for a 200 sq m residential plot in Dehradun'))
  assert.equal(p.state, undefined)
  assert.equal(p.toolArgs.filters?.state, 'Uttarakhand')
  assert.match(p.query, /Dehradun/) // the place reaches retrieval v2 through the text (soft boost)
})

test('M-ABS-07: a state given in turn 1 is not asked again, and is the one hard state', async () => {
  const t1 = search(await plan('FAR for a 200 sq m residential plot in Dehradun'))
  const t2 = search(await plan('and for a hotel on 500 sq m?', stored(t1)))
  assert.equal(t2.state, 'Uttarakhand')
  // A new, unrelated bylaws question still knows the state from the conversation.
  const t3 = search(await plan('What is the ground coverage for a commercial plot of 300 sq m?', stored(t1)))
  assert.equal(t3.state, 'Uttarakhand')
})

test('"state not indexed" only when the registry has no document for the state, never by folder name', async () => {
  // The folder list lacks Madhya Pradesh, the registry has it: answered.
  const p = await plan('FAR for a 200 sq m residential plot in Bhopal', null, { folder: ['Uttarakhand'] })
  assert.equal(p.kind, 'search')
  const q = reply(await plan('FAR for a 200 sq m residential plot in Kerala', null, { registry: ['Uttarakhand'] }))
  assert.equal(q.reason, 'state-not-indexed')
  // The registry cannot say (empty): search rather than refuse.
  assert.equal((await plan('FAR for a 200 sq m residential plot in Kerala', null, { registry: [] })).kind, 'search')
})

test('D-18: state missing -> one question naming the states found in the top results', async () => {
  probes = []
  const p = reply(await plan('FAR for a 200 sq m residential plot', null, { probe: ['Uttarakhand', 'Uttar Pradesh'] }))
  assert.equal(p.reason, 'clarify')
  assert.match(p.text, /which state or city/)
  assert.match(p.text, /Uttarakhand and Uttar Pradesh/)
  assert.equal(probes.length, 1)
  // Only one state comes up: no question, a softly scoped search.
  assert.equal((await plan('FAR for a 200 sq m residential plot', null, { probe: ['Uttarakhand'] })).kind, 'search')
  // "All states": no state question at all.
  probes = []
  assert.equal((await plan('FAR for a 200 sq m residential plot in all states')).kind, 'search')
  assert.equal(probes.length, 0)
})

test('only the slots the figure needs: FAR with a road width needs no plot area; setbacks need no use', () => {
  const far = checkRequirementsV2('FAR for a hotel on an 18 m road in Dehradun', analyzeQuery('FAR for a hotel on an 18 m road in Dehradun'), 'Uttarakhand')
  assert.deepEqual(far.missing, [])
  const setback = checkRequirementsV2('setbacks for a 300 sq m plot', analyzeQuery('setbacks for a 300 sq m plot'), 'Uttarakhand')
  assert.deepEqual(setback.missing, [])
  const coverage = checkRequirementsV2('ground coverage on an 18 m road', analyzeQuery('ground coverage on an 18 m road'), 'Uttarakhand')
  assert.deepEqual(coverage.missing, ['area', 'use'])
  assert.equal(checkRequirementsV2('what is FAR?', analyzeQuery('what is FAR?'), null).numeric, false)
})

test('flag off: the v1 plan is unchanged (a named state is a hard state)', async (t) => {
  // Off explicitly: since S1.08 the default comes from config/flags.json.
  const before = process.env.RAG_RETRIEVAL_V2
  process.env.RAG_RETRIEVAL_V2 = '0'
  t.after(() => { if (before === undefined) delete process.env.RAG_RETRIEVAL_V2; else process.env.RAG_RETRIEVAL_V2 = before })
  const p = await planDocumentQuery({ content: 'FAR for a 200 sq m residential plot in Dehradun', previous: null, available, statesWithBylaws: async () => ['Uttarakhand'] })
  assert.equal(search(p).state, 'Uttarakhand')
})

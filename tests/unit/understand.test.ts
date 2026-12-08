// Gaps B3, B12, D7, C6 together: how one chat message is answered from the documents.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { filtersFrom, planDocumentQuery, previousSearchFrom, type DocumentQueryPlan, type PreviousSearch } from '../../lib/rag/understand'

const available = { bylaws: true, nas: true }
const INDEXED = ['Uttar Pradesh', 'Uttarakhand']
let listed = 0
const statesWithBylaws = async () => { listed++; return INDEXED }

const plan = (content: string, previous: PreviousSearch | null = null) =>
  planDocumentQuery({ content, previous, available, statesWithBylaws })

/** The previous turn as stored, read back the way the route reads it. */
const stored = (p: DocumentQueryPlan): PreviousSearch => {
  assert.ok(p.kind !== 'none')
  const prev = previousSearchFrom([{ name: p.source === 'bylaws' ? 'bylaws_search' : 'nas_semantic_search', args: p.toolArgs }])
  assert.ok(prev)
  return prev
}

const search = (p: DocumentQueryPlan) => {
  assert.equal(p.kind, 'search', JSON.stringify(p))
  return p as Extract<DocumentQueryPlan, { kind: 'search' }>
}
const reply = (p: DocumentQueryPlan) => {
  assert.equal(p.kind, 'reply', JSON.stringify(p))
  return p as Extract<DocumentQueryPlan, { kind: 'reply' }>
}

test('B3: a place in the question limits the search to its state', async () => {
  const p = search(await plan('FAR for 200 sq m residential plot in Dehradun'))
  assert.equal(p.state, 'Uttarakhand')
  assert.equal(p.toolArgs.filters?.city, 'Dehradun')
  assert.equal(search(await plan('लखनऊ में 300 वर्ग मीटर आवासीय भूखंड पर सेटबैक कितना होगा')).state, 'Uttar Pradesh')
  assert.equal(search(await plan('ddun me 300 sqm residential plot pe kitni coverage milegi')).state, 'Uttarakhand')
})

test('B3: a state with no bylaws of its own is told so, never searched in another state', async () => {
  const p = reply(await plan('FAR for 200 sq m residential plot in Mumbai'))
  assert.equal(p.reason, 'state-not-indexed')
  assert.match(p.text, /no Maharashtra bylaws/)
  assert.equal(p.toolArgs.filters?.state, 'Maharashtra')
})

test('B3: no place listing is fetched for a question without a place, nor for NAS questions', async () => {
  listed = 0
  await plan('what is the minimum staircase width')
  await plan('what are the payment terms in the agreement with ABC')
  assert.equal(listed, 0)
})

test('D7: a numeric bylaw question missing its state and plot gets one clarifying question', async () => {
  const p = reply(await plan('What is the FAR for a residential plot?'))
  assert.equal(p.reason, 'clarify')
  assert.equal(p.text, 'To give the FAR from the right bylaws, could you tell me which state or city the plot is in and the plot area with its unit (for example 200 sq m)?')
  assert.deepEqual(p.toolArgs.filters?.pending, ['state', 'area'])
})

test('D7: a Hindi question is asked back in Hindi', async () => {
  const p = reply(await plan('आवासीय भूखंड पर सेटबैक कितना होगा'))
  assert.match(p.text, /राज्य या शहर/)
})

test('D7 + B12: the answer to the clarifying question completes the original question', async () => {
  const first = reply(await plan('What is the FAR for a residential plot?'))
  const second = search(await plan('Dehradun, 200 sq m', stored(first)))
  assert.equal(second.state, 'Uttarakhand')
  assert.equal(second.query, 'FAR (residential) for a 200 sq m plot')
  assert.match(second.question, /^Dehradun, 200 sq m\n\(That is: FAR \(residential\) for a 200 sq m plot\)$/)
})

test('D7 + B12: a partial answer asks only for what is still missing', async () => {
  const first = reply(await plan('What is the FAR for a residential plot?'))
  const second = reply(await plan('in Dehradun', stored(first)))
  assert.deepEqual(second.toolArgs.filters?.pending, ['area'])
  assert.match(second.text, /plot area/)
  assert.doesNotMatch(second.text, /state or city/)
  const third = search(await plan('250 sq m', stored(second)))
  assert.equal(third.state, 'Uttarakhand')
  assert.match(third.query, /FAR/)
  assert.match(third.query, /250 sq m/)
})

test('B12: "and for commercial?" keeps the place, topic and plot; the use changes', async () => {
  const first = search(await plan('setback for a 200 sq m residential plot in Dehradun'))
  const second = search(await plan('and for commercial?', stored(first)))
  assert.equal(second.state, 'Uttarakhand')
  assert.equal(second.query, 'setback (commercial) for a 200 sq m plot')
  assert.deepEqual(second.toolArgs.filters?.uses, ['commercial'])
  assert.equal(second.toolArgs.filters?.city, 'Dehradun')
})

test('B12: a follow-up naming another place: the new place wins', async () => {
  const first = search(await plan('setback for a 200 sq m residential plot in Dehradun'))
  const second = search(await plan('and in Lucknow?', stored(first)))
  assert.equal(second.state, 'Uttar Pradesh')
  assert.match(second.query, /setback/)
})

test('B12: a follow-up keeps the place across several turns', async () => {
  const t1 = search(await plan('FAR for a 300 sq m residential plot in Haridwar'))
  const t2 = search(await plan('and for commercial?', stored(t1)))
  const t3 = search(await plan('and parking?', stored(t2)))
  assert.equal(t3.state, 'Uttarakhand')
  assert.equal(t3.query, 'parking (commercial) for a 300 sq m plot')
})

test('B12: a new bylaws question without a place keeps the conversation\'s state', async () => {
  const first = search(await plan('FAR for a 300 sq m residential plot in Haridwar'))
  const second = search(await plan('what is the minimum staircase width', stored(first)))
  assert.equal(second.state, 'Uttarakhand')
})

test('B12: stored filters are validated when read back', () => {
  assert.deepEqual(filtersFrom({ state: 'Uttarakhand', uses: ['commercial', 'nonsense'], area: -5, pending: ['state', 'x'] }), {
    state: 'Uttarakhand', uses: ['commercial'], pending: ['state'],
  })
  assert.deepEqual(filtersFrom('junk'), {})
  assert.equal(previousSearchFrom([{ name: 'other_tool', args: { query: 'x' } }]), null)
  // Older turns stored only the query: still a previous search, with no filters.
  assert.deepEqual(previousSearchFrom([{ name: 'bylaws_search', args: { query: 'FAR for 200 sq m' } }]), { source: 'bylaws', query: 'FAR for 200 sq m', filters: {} })
})

test('chat messages are not answered from the documents', async () => {
  for (const q of ['open space for team lunch', 'zoning of the site meeting', 'what tasks are due this week', 'create a task for setback drawings']) {
    assert.equal((await plan(q)).kind, 'none', q)
  }
})

test('C6: a long bylaws question is condensed for the search; the answer is written for the original', async () => {
  const pad = Array.from({ length: 30 }, () => 'The client called again and we discussed the lobby tiles and the furniture layout at length.').join(' ')
  const long = `${pad} Our plot in Dehradun is 450 sq m and it will be commercial. ${pad} What is the maximum ground coverage allowed?`
  const p = search(await plan(long))
  assert.equal(p.condensed, true)
  assert.equal(p.state, 'Uttarakhand')
  assert.ok(p.query.length < long.length / 2)
  assert.match(p.query, /450 sq m/)
  assert.equal(p.question, long.trim())
})

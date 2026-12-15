import { test } from 'node:test'
import assert from 'node:assert/strict'

import { maxTurnsFor, runChatItem } from '../../scripts/eval/chat-run'
import { chatTransport, parseChatStream, parseTabStream, tabTransport, type Poster } from '../../scripts/eval/chat-stream'
import type { ChatItem } from '../../scripts/eval/sim-user'

const nd = (...frames: object[]) => frames.map((f) => JSON.stringify(f)).join('\n') + '\n'
const clarify = (text: string) => nd({ type: 'start', conversationId: 'conv1' }, { type: 'text', delta: text },
  { type: 'done', provider: 'rule', model: 'clarify', toolsUsed: ['bylaws_search'] })
const answer = (text: string) => nd({ type: 'start', conversationId: 'conv1' }, { type: 'text', delta: text },
  { type: 'done', provider: 'openai', model: 'gpt-x-2025-01-01', toolsUsed: ['bylaws_search'], queryLogId: 'q9' })

/** A stub model behind the real stream format: scripted replies, records what it was sent. */
function scripted(replies: string[]) {
  const sent: Array<{ path: string; body: Record<string, unknown> }> = []
  const post: Poster = async (path, body) => {
    sent.push({ path, body: JSON.parse(body) })
    return { status: 200, body: replies[Math.min(sent.length - 1, replies.length - 1)]!, headers: new Headers() }
  }
  return { post, sent }
}

const item: ChatItem = {
  id: 'c1', language: 'en', question: 'What is the FAR for a residential plot in Bihar?',
  slots: { state: 'Bihar', plot_area: '250 sq m' }, required_slots: ['plot_area', 'road_width'],
}

test('2-turn clarify then answer: conversation kept, turns recorded', async () => {
  const s = scripted([clarify('What is the plot area?'), clarify('What is the road width?'), answer('FAR is 1.75 [1].')])
  const row = await runChatItem(item, chatTransport(s.post))
  assert.equal(row.turns.length, 3)
  assert.equal(row.clarifyTurns, 2)
  assert.equal(row.finalKind, 'answer')
  assert.equal(row.answer, 'FAR is 1.75 [1].')
  assert.equal(row.route, 'bylaws')
  assert.equal(row.provider, 'openai')
  assert.deepEqual(row.turns[0]!.asked, ['plot_area'])
  assert.equal(row.turns[1]!.user, 'The plot area is 250 sq m.')
  assert.equal(s.sent[1]!.body.conversationId, 'conv1', 'the second turn continues the conversation')
  assert.equal(row.turns[2]!.trace.queryLogId, 'q9')
  assert.equal(row.turnLimitHit, false)
  assert.deepEqual(row.reAsks, [])
})

test('route "not bylaws" is recorded', async () => {
  const s = scripted([nd({ type: 'start', conversationId: 'c' }, { type: 'text', delta: 'Hello!' }, { type: 'done', provider: 'openai', model: 'm-1', toolsUsed: [] })])
  const row = await runChatItem(item, chatTransport(s.post))
  assert.equal(row.route, 'not-bylaws')
  assert.equal(row.finalKind, 'answer')
})

test('turn limit = required slots + 2; hitting it is recorded, re-asks counted', async () => {
  assert.equal(maxTurnsFor(item), 4)
  const s = scripted([clarify('What is the plot area?')])
  const row = await runChatItem(item, chatTransport(s.post))
  assert.equal(row.turns.length, 4)
  assert.equal(row.turnLimitHit, true)
  assert.equal(row.finalKind, 'clarify')
  assert.equal(row.answer, '')
  assert.equal(row.reAsks.length, 2, 'turns 2 and 3 asked the plot area again (turn 4 is the limit, not replied)')
})

test('persona C goes to the Bylaws tab with the state in the dropdown', async () => {
  const s = scripted([nd({ type: 'matches', matches: [] }, { type: 'text', delta: 'FAR 1.75 [1]' }, { type: 'done', provider: 'openai', model: 'm-1' })])
  const row = await runChatItem({ ...item, question: 'FAR for a residential plot?' }, chatTransport(s.post), { persona: 'C', tab: tabTransport(s.post) })
  assert.equal(s.sent[0]!.path, '/api/nas/bylaws/answer')
  assert.deepEqual(s.sent[0]!.body, { query: 'FAR for a residential plot?', state: 'Bihar' })
  assert.equal(row.route, 'bylaws-tab')
})

test('stream parsing: state-not-indexed, unavailable, error frame, HTTP 401', () => {
  assert.equal(parseChatStream(200, nd({ type: 'done', provider: 'rule', model: 'state-not-indexed', toolsUsed: ['bylaws_search'] })).kind, 'state-not-indexed')
  assert.equal(parseChatStream(200, nd({ type: 'done', provider: null, model: 'search-unavailable', toolsUsed: [] })).kind, 'unavailable')
  assert.equal(parseChatStream(200, nd({ type: 'text', delta: 'x' }, { type: 'error', error: 'snag' })).kind, 'error')
  const r401 = parseChatStream(401, '{"error":"x"}')
  assert.equal(r401.kind, 'error')
  assert.equal(r401.status, 401)
  assert.equal(parseTabStream(200, nd({ type: 'matches' }, { type: 'notfound' }, { type: 'done', provider: null, model: null })).kind, 'not-found')
})

test('a transport failure is recorded in the row, not thrown', async () => {
  const row = await runChatItem(item, { send: async () => { throw new Error('socket hang up') } })
  assert.equal(row.finalKind, 'error')
  assert.equal(row.error, 'socket hang up')
})

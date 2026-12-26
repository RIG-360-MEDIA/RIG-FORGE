// Gap A3: chat history never stores file text from tool results.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { toolCallsForStorage } from '../../lib/privacy/tool-call-log'

test('A3: tool results are reduced to a summary, args masked', () => {
  const secretFileText = 'CONFIDENTIAL salary of Rahul is 1,20,000; PAN ABCPE1234F'
  const stored = toolCallsForStorage([
    { name: 'nas_read', args: { server: 'WD', path: '/HR/x.txt' }, result: { content: secretFileText }, errored: false },
    { name: 'nas_semantic_search', args: { query: 'PAN ABCPE1234F' }, result: { matches: [{ excerpt: secretFileText }, {}] }, errored: false },
    { name: 'propose_send_chat_message', args: { recipient: 'a', message: 'hi' }, result: { proposed: true, action: 'chat_send_message', args: {} }, errored: false },
  ])!
  const json = JSON.stringify(stored)
  assert.ok(!json.includes('CONFIDENTIAL'), json)
  assert.ok(!json.includes('ABCPE1234F'), json)
  assert.equal(stored[1].result?.matchesCount, 2)
  assert.equal(stored[2].result?.action, 'chat_send_message')
  assert.equal((stored[1].args as { query: string }).query, 'PAN [PAN REMOVED]')
})

test('A3: nothing to store gives undefined', () => {
  assert.equal(toolCallsForStorage([]), undefined)
  assert.equal(toolCallsForStorage(undefined), undefined)
})

test('the answer of the new library is kept in its separate fields, and only in their exact shape', () => {
  const view = {
    status: 'answered', text: 'Leave 3 m open in front.', warnings: [], note: '', place: null, closest: [], pictures: [], files: [], facts: [],
    sources: [{ number: 1, origin: 'law', paper: 'Building Rules', dated: null, page: 12, clause: null, words: ['3.00 m'], link: '/api/forge-door/page?origin=law&piece=41&page=12' }],
  }
  const kept = (one: unknown) => toolCallsForStorage([{ name: 'bylaws_search', args: {}, result: { passages: 1, view: one }, errored: false }])![0]!.result!.view
  assert.deepEqual(kept(view), view)
  assert.deepEqual(kept({ ...view, body: 'the whole file' }), view, 'a field that is not known is not stored')
  assert.equal(kept({ content: 'the whole file' }), undefined)
  assert.equal(kept({ ...view, sources: [{ ...view.sources[0], link: 'https://elsewhere.example' }] }), undefined)
})

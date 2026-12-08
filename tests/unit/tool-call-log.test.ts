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

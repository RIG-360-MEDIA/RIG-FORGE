import assert from 'node:assert/strict'
import { test } from 'node:test'

import { checkActions } from '@/lib/coworkers/plugins'
import { saysItChanges } from '@/lib/coworkers/writes'

const says = (name: string, describe = 'x'): boolean => saysItChanges({ name, describe })

test('a tool that says it sends, changes or deletes is known by its name or its first word', () => {
  for (const n of ['send_message', 'sendMessage', 'chat_postMessage', 'chat.delete', 'create-issue', 'gmail_send', 'delete_file', 'issue_update', 'find_and_delete', 'place_order']) assert.ok(says(n), n)
  assert.ok(says('mailbox', 'Sends an email to the address given.'))
  assert.ok(says('files', 'Deleting a file for good.'))
})

test('a tool that looks stays a look, also when a changing word stands in its name', () => {
  for (const n of ['get_post', 'list_share_links', 'search_messages', 'searchBooks', 'weather', 'read_file', 'get_update_history']) assert.ok(!says(n), n)
  assert.ok(!says('weather', 'The weather of a place, updated each hour.'))
})

test('an admin cannot switch on such a tool as one that only looks; as one that asks first they can', () => {
  const a = { name: 'send_message', describe: 'Sends a message.', schema: { type: 'object', properties: {} }, on: true }
  assert.equal(checkActions('mcp', [{ ...a, risk: 'R' }]), null)
  assert.ok(checkActions('mcp', [{ ...a, risk: 'S' }]))
  assert.ok(checkActions('mcp', [{ ...a, risk: 'R', on: false }]), 'switched off it does nothing')
  assert.ok(checkActions('mcp', [{ ...a, name: 'get_message', describe: 'Reads a message.', risk: 'R' }]))
})

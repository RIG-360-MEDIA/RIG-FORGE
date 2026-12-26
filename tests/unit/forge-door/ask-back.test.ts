// Without its model the engine asks the person which question is meant. The chat
// shows that question; it does not hand the message to the old chat.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askDoor, type ChatDeps } from '../../../lib/rag/forge-door/chat'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { openDoor } from '../../../lib/rag/forge-door/client'
import { wantsAppFacts } from '../../../lib/rag/forge-door/talk'
import { ENV, fakeDoor, reply } from './fake-door'

const ASKED = 'I am not sure I read that right, so I have not looked it up. Did you mean: "my open tasks"? If so, type it like that.'

test('a question back from the picker is shown, also when a certain library is expected', async () => {
  const back = reply({ answer: null, status: 'ask', text: ASKED, parts: [], note: '', place: null, facts: [] })
  const door = fakeDoor([{ state: 'done', steps: [], reply: back }])
  let t = 0
  const deps: ChatDeps = {
    access: (org) => doorFor(org, { ...ENV, FORGE_DOOR_LIBRARY: 'made_up_library' }),
    foldersOf: async () => [],
    open: (access) => openDoor(access, door.fetch),
    recent: async () => [{ role: 'USER', content: 'now', toolCalls: null }],
    clock: { now: () => t, sleep: async (ms) => { t += ms } },
  }
  const got = await askDoor({ organizationId: 'org-a', user: { id: 'u-1' }, conversationId: 'c-1', question: 'what are my open tasks?' }, deps)
  assert.ok(got?.text.includes('Did you mean'))
  assert.equal(got!.outcome, 'clarify')
})

// The wordings the engine offers (door/pick_plain.py): typed as offered, each must reach the engine again.
test('every offered wording counts as a question about what the app holds', () => {
  for (const said of ['projects', 'on hold projects', 'high priority projects', 'late tasks', 'my open tasks', 'tasks finished this month', 'tasks due today',
    'finished tasks', 'tasks in progress', 'tickets', 'pending tickets', 'pending payments', 'who is working now', 'who is not working now',
    'my meetings tomorrow', 'meetings this week', 'my unread mails', 'unread mails']) {
    assert.ok(wantsAppFacts(said), said)
  }
})

test('a question about work in Latin-letter Hindi reaches the engine too', () => {
  for (const said of ['mera kaam is mahine complete hua kya', 'Meena abhi kaam pe hai kya']) assert.ok(wantsAppFacts(said), said)
})

// Plan step 36: a wrong or empty library, and an office box that is away, leave
// the question to the present search. Never an answer, never "not found".
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askDoor, type ChatDeps } from '../../../lib/rag/forge-door/chat'
import { openDoor, type DoorFetch } from '../../../lib/rag/forge-door/client'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { ENV, QUESTION, fakeDoor, reply } from './fake-door'

const deps = (fetch: DoorFetch, env: Record<string, string> = ENV): ChatDeps => ({
  access: (org) => doorFor(org, env),
  open: (access) => openDoor(access, fetch),
  recent: async () => [{ role: 'USER', content: QUESTION, toolCalls: null }],
  clock: { sleep: async () => {} },
})
const ask = (d: ChatDeps) => askDoor({ organizationId: 'org-a', user: { id: 'u1' }, conversationId: 'c1', question: QUESTION }, d)
const done = (more: Record<string, unknown>) => fakeDoor([{ state: 'done', steps: [], reply: reply(more) }]).fetch
const NOT_FOUND = { status: 'not_found', parts: [], text: 'Not found.' }

test('an empty library never answers, not even "not found"', async () => {
  assert.equal(await ask(deps(done({ ...NOT_FOUND, library: { name: 'law_live', states: 0 } }))), null)
})

test('a library that is not the one meant never answers', async () => {
  const env = { ...ENV, FORGE_DOOR_LIBRARY: 'law_live' }
  assert.equal(await ask(deps(done({ library: { name: 'law_try', states: 24 } }), env)), null)
  assert.equal(await ask(deps(done({}), env)), null)
  assert.ok(await ask(deps(done({ library: { name: 'law_live', states: 24 } }), env)))
})

test('an office box that is away: the present search answers, at once or in the middle', async () => {
  const gone: DoorFetch = async () => { throw new TypeError('fetch failed') }
  assert.equal(await ask(deps(gone)), null)
  for (const code of [502, 503, 530]) {
    assert.equal(await ask(deps(async () => new Response('', { status: code }))), null)
  }
  const fine = fakeDoor().fetch
  let calls = 0
  const dies: DoorFetch = async (url, init) => { if (++calls > 1) throw new TypeError('gone'); return fine(url, init) }
  assert.equal(await ask(deps(dies)), null)
})

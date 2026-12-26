// A wrong or empty library, and an office box that is away: the person is told
// that the library cannot be reached. Never an answer, never "not found", and
// never an answer of the old library instead.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askDoor, type ChatDeps } from '../../../lib/rag/forge-door/chat'
import { openDoor, type DoorFetch } from '../../../lib/rag/forge-door/client'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { LIBRARY_AWAY } from '../../../lib/rag/forge-door/library'
import { ENV, QUESTION, fakeDoor, reply } from './fake-door'

const deps = (fetch: DoorFetch, env: Record<string, string> = ENV): ChatDeps => ({
  access: (org) => doorFor(org, env),
  foldersOf: async () => [],
  open: (access) => openDoor(access, fetch),
  recent: async () => [{ role: 'USER', content: QUESTION, toolCalls: null }],
  clock: { sleep: async () => {} },
})
const ask = (d: ChatDeps) => askDoor({ organizationId: 'org-a', user: { id: 'u1' }, conversationId: 'c1', question: QUESTION }, d)
const done = (more: Record<string, unknown>) => fakeDoor([{ state: 'done', steps: [], reply: reply(more) }]).fetch
const away = async (d: ChatDeps): Promise<void> => {
  const got = await ask(d)
  assert.deepEqual([got?.outcome, got?.text], ['unavailable', LIBRARY_AWAY])
}
const NOT_FOUND = { status: 'not_found', parts: [], text: 'Not found.' }

test('an empty library never answers, not even "not found"', async () => {
  await away(deps(done({ ...NOT_FOUND, library: { name: 'law_live', states: 0 } })))
})

test('a library that is not the one meant never answers', async () => {
  const env = { ...ENV, FORGE_DOOR_LIBRARY: 'law_live' }
  await away(deps(done({ library: { name: 'law_try', states: 24 } }), env))
  await away(deps(done({}), env))
  assert.ok(await ask(deps(done({ library: { name: 'law_live', states: 24 } }), env)))
})

test('an office box that is away, at once or in the middle', async () => {
  const gone: DoorFetch = async () => { throw new TypeError('fetch failed') }
  await away(deps(gone))
  for (const code of [502, 503, 530]) {
    await away(deps(async () => new Response('', { status: code })))
  }
  const fine = fakeDoor().fetch
  let calls = 0
  const dies: DoorFetch = async (url, init) => { if (++calls > 1) throw new TypeError('gone'); return fine(url, init) }
  await away(deps(dies))
})

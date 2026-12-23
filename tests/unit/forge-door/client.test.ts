// Signing and calling the chat engine, and waiting for a slow answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { openDoor, type DoorFetch, type DoorQuestion } from '../../../lib/rag/forge-door/client'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { signedHeaders } from '../../../lib/rag/forge-door/sign'
import { askAndWait } from '../../../lib/rag/forge-door/wait'
import { ENV, fakeDoor, reply } from './fake-door'

const ACCESS = doorFor('org-a', ENV)!
const ASK: DoorQuestion = { readers: [{ user: 'u-1', groups: ['staff'] }], question: 'Setback?', before: [] }
const answer = (status: number, body: unknown = {}): DoorFetch => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

test('the signature is the one services/forge-memory door/sign.py makes', () => {
  // Computed once with sign("test-key-not-a-secret", "firm_one", path, body, at=1700000000, once=...) in Python.
  const fixed = { at: 1700000000, once: '0123456789abcdef0123456789abcdef' }
  assert.deepEqual(signedHeaders('test-key-not-a-secret', 'firm_one', '/v1/start', '{"user":"u-1","question":"सेटबैक 3 m?"}', fixed), {
    'x-forge-firm': 'firm_one', 'x-forge-time': '1700000000', 'x-forge-once': '0123456789abcdef0123456789abcdef',
    'x-forge-sign': '0ba4ca8128af7f4123c9ae7db488a4810ef1d336cb03f8d31cbb7d4aa48834cd',
  })
  assert.equal(signedHeaders('test-key-not-a-secret', 'firm_one', '/v1/look', '', fixed)['x-forge-sign'], '24c742f8a8559cde166a86a8703c265795afff565d15918c289476bd6466f7ac')
})

test('every request has a fresh once-value and the time of now', () => {
  const a = signedHeaders('k', 'f', '/v1/look', '')
  const b = signedHeaders('k', 'f', '/v1/look', '')
  assert.notEqual(a['x-forge-once'], b['x-forge-once'])
  assert.ok(a['x-forge-once'].length >= 16)
  assert.ok(Math.abs(Number(a['x-forge-time']) - Date.now() / 1000) < 5)
})

test('start and look: signed over the door\'s own path, sent below the prefix', async () => {
  const door = fakeDoor()
  const open = openDoor(ACCESS, door.fetch)
  const started = await open.start(ASK)
  assert.equal(started.kind, 'started')
  assert.equal(door.seen[0]!.url, 'https://door.example/door/v1/start')
  const looked = await open.look('u-1', started.kind === 'started' ? started.ticket : '')
  assert.equal(looked.kind, 'done')
  assert.deepEqual(Object.keys(door.seen[1]!.body).sort(), ['ticket', 'user'])
})

test('the office connector headers go along when they are set', async () => {
  const old = { id: process.env.CF_ACCESS_CLIENT_ID, secret: process.env.CF_ACCESS_CLIENT_SECRET }
  process.env.CF_ACCESS_CLIENT_ID = 'test-id'
  process.env.CF_ACCESS_CLIENT_SECRET = 'test-secret'
  try {
    const door = fakeDoor()
    await openDoor(ACCESS, door.fetch).start(ASK)
    assert.equal(door.seen[0]!.headers['CF-Access-Client-Id'], 'test-id')
    assert.equal(door.seen[0]!.headers['CF-Access-Client-Secret'], 'test-secret')
  } finally {
    if (old.id === undefined) delete process.env.CF_ACCESS_CLIENT_ID; else process.env.CF_ACCESS_CLIENT_ID = old.id
    if (old.secret === undefined) delete process.env.CF_ACCESS_CLIENT_SECRET; else process.env.CF_ACCESS_CLIENT_SECRET = old.secret
  }
})

test('troubles are told apart', async () => {
  const kinds: Array<[DoorFetch, string]> = [
    [async () => { throw new TypeError('fetch failed') }, 'unreachable'],
    [async () => { throw new DOMException('too slow', 'TimeoutError') }, 'unreachable'],
    [answer(502), 'unreachable'], [answer(503), 'unreachable'], [answer(530), 'unreachable'],
    [answer(401), 'refused'], [answer(403), 'refused'], [answer(302), 'refused'],
    [answer(429), 'busy'],
    [answer(500), 'failed'], [answer(404), 'failed'], [answer(422), 'failed'],
    [answer(202, '<html>'), 'failed'], [answer(202, { ticket: 5 }), 'failed'], [answer(202, []), 'failed'],
  ]
  for (const [fetchFn, kind] of kinds) assert.equal((await openDoor(ACCESS, fetchFn).start(ASK)).kind, kind)
})

test('look: a failed question carries its code, an unknown state or a reply of another shape is a failure', async () => {
  const look = (body: unknown) => openDoor(ACCESS, answer(200, body)).look('u-1', 't'.repeat(24))
  assert.deepEqual(await look({ state: 'failed', steps: [], code: 429, why: 'busy' }), { kind: 'busy', code: 429 })
  assert.deepEqual(await look({ state: 'failed', steps: [], code: 403, why: 'not allowed' }), { kind: 'refused', code: 403 })
  assert.deepEqual(await look({ state: 'failed', steps: [], code: 500, why: 'x' }), { kind: 'failed', code: 500 })
  assert.deepEqual(await look({ state: 'failed', steps: [], code: 'broken', why: 'a part was down' }), { kind: 'broken' })
  assert.deepEqual(await look({ state: 'failed', steps: [], code: 'something new' }), { kind: 'failed' })
  assert.deepEqual(await look({ state: 'working', steps: ['papers of Dehradun'] }), { kind: 'waiting', steps: ['papers of Dehradun'] })
  for (const bad of [{ state: 'dreaming' }, { state: 'done', steps: [] }, { state: 'done', steps: [], reply: { status: 'answered' } }, { state: 'done', steps: [], reply: reply({ status: 'maybe' }) }]) {
    assert.equal((await look(bad)).kind, 'failed')
  }
})

test('held: only a plain false counts as not held; an older door without the field is held', async () => {
  const held = async (r: Record<string, unknown>) => {
    const got = await openDoor(ACCESS, answer(200, { state: 'done', steps: [], reply: r })).look('u-1', 't'.repeat(24))
    return got.kind === 'done' ? got.reply.held : got.kind
  }
  const { held: _held, ...without } = reply()
  assert.equal(await held(reply({ held: false })), false)
  assert.equal(await held(reply({ held: true })), true)
  assert.equal(await held(without), true)
})

test('page and mark', async () => {
  const door = fakeDoor()
  const open = openDoor(ACCESS, door.fetch)
  const page = await open.page({ readers: ASK.readers, origin: 'law', piece: 41, page: 12 })
  assert.equal(page.kind, 'page')
  assert.equal((await openDoor(ACCESS, answer(404)).page({ readers: ASK.readers, origin: 'law', piece: 1 })).kind, 'missing')
  assert.equal((await openDoor(ACCESS, answer(200, '<html>')).page({ readers: ASK.readers, origin: 'law', piece: 1 })).kind, 'failed', 'only a picture is passed on')
  assert.deepEqual(await open.mark({ reader: ASK.readers[0]!, answer: 7, good: false, why: 'wrong year' }), { kind: 'kept' })
  assert.deepEqual(door.seen.at(-1)!.body, { reader: { user: 'u-1', groups: ['staff'] }, answer: 7, good: false, why: 'wrong year' })
})

// ─── Waiting ─────────────────────────────────────────────────────────────────

function clock() {
  let t = 0
  return { now: () => t, sleep: async (ms: number) => { t += ms } }
}

test('waiting: looks every 2 to 3 seconds, tells the steps, gives the reply', async () => {
  const door = fakeDoor([{ state: 'waiting', steps: [] }, { state: 'working', steps: ['a'] }, { state: 'working', steps: ['a', 'b'] }, { state: 'done', steps: ['a', 'b'], reply: reply() }])
  const steps: string[][] = []
  const time = clock()
  const out = await askAndWait(openDoor(ACCESS, door.fetch), ASK, { ...time, onSteps: (s) => { steps.push(s) } })
  assert.equal(out.kind, 'done')
  assert.deepEqual(steps, [[], ['a'], ['a', 'b']])
  assert.ok(time.now() / 4 >= 2000 && time.now() / 4 <= 3000, String(time.now()))
})

test('waiting ends: a door that never finishes is a failure, not a hang', async () => {
  const out = await askAndWait(openDoor(ACCESS, fakeDoor([{ state: 'working', steps: [] }]).fetch), ASK, clock())
  assert.equal(out.kind, 'failed')
})

test('waiting: a short break of the line is survived, a long one is not', async () => {
  const flaky = (bad: number) => {
    const ok = JSON.stringify({ state: 'done', steps: [], reply: reply() })
    return fakeDoor(undefined, { '/v1/look': (n) => n <= bad ? new Response('', { status: 502 }) : new Response(ok, { status: 200 }) })
  }
  assert.equal((await askAndWait(openDoor(ACCESS, flaky(2).fetch), ASK, clock())).kind, 'done')
  assert.equal((await askAndWait(openDoor(ACCESS, flaky(99).fetch), ASK, clock())).kind, 'unreachable')
})

test('waiting: a door that was restarted is asked once more, not for ever', async () => {
  const lost = fakeDoor(undefined, { '/v1/look': (n) => n === 1 ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ state: 'done', steps: [], reply: reply() })) })
  assert.equal((await askAndWait(openDoor(ACCESS, lost.fetch), ASK, clock())).kind, 'done')
  assert.equal(lost.seen.filter((s) => s.path === '/v1/start').length, 2)
  const always = fakeDoor(undefined, { '/v1/look': () => new Response('{}', { status: 404 }) })
  assert.equal((await askAndWait(openDoor(ACCESS, always.fetch), ASK, clock())).kind, 'failed')
  assert.equal(always.seen.filter((s) => s.path === '/v1/start').length, 2)
})

test('waiting: a place the library no longer knows is left out the second time', async () => {
  const door = fakeDoor([{ state: 'failed', steps: [], code: 404, why: 'this place is not known' }, { state: 'done', steps: [], reply: reply() }])
  const out = await askAndWait(openDoor(ACCESS, door.fetch), { ...ASK, place: { number: 5, name: 'Dehradun', not_held: '' } }, clock())
  assert.equal(out.kind, 'done')
  const starts = door.seen.filter((s) => s.path === '/v1/start')
  assert.deepEqual(starts.map((s) => 'place' in s.body), [true, false])
})

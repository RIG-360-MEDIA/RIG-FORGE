// The real routes with a stand-in database and a stand-in network: who may open
// a page, what the chat streams with the switch on, that it streams the very
// same as today with the switch off, and the WhatsApp chat.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { ENV, fakeDoor, reply, type FakeDoor } from './fake-door'

type Row = Record<string, unknown>
const OLD_ENV = { ...process.env }
const OLD_FETCH = globalThis.fetch

/** No state named: the present search asks back without any network, so its stream can be compared to the letter. */
const NO_PLACE = 'What is the minimum setback for a 200 sq m residential plot?'

let messages: Row[] = []
let notices: Row[] = []
let vote: { rating: string; reasons: string[] } | null = null
let external = false
let door: FakeDoor = fakeDoor()
let sent: Array<{ to: string; message: string }> = []
let strangers: string[] = []

/** A database of nothing but what these routes read and write. */
const tables: Record<string, Record<string, (a: any) => unknown>> = { // eslint-disable-line @typescript-eslint/no-explicit-any
  user: {
    findMany: () => [{ id: 'admin-1' }],
    findUnique: ({ where }) => ({ id: where.id, name: 'Test Person', role: 'EMPLOYEE', isActive: true }),
    findFirst: () => ({ id: 'u-1', name: 'Test Person', role: 'EMPLOYEE', organizationId: 'org-a', customRole: external ? { isExternal: true } : null }),
  },
  assistantUsage: { upsert: () => ({ messageCount: 1 }) },
  assistantConversation: {
    findFirst: ({ where }) => ({ id: where.id ?? 'c-1' }),
    create: () => ({ id: 'c-1' }),
    update: () => ({}),
  },
  assistantMessage: {
    create: ({ data }) => { messages.unshift(JSON.parse(JSON.stringify(data)) as Row); return data },
    count: () => messages.length,
    findMany: ({ take }) => messages.slice(0, take),
  },
  ragQueryLog: { create: () => ({}), findFirst: () => ({ id: 'q-1', route: 'chat_docs', question: 'what is the set back' }) },
  ragFeedback: {
    findUnique: () => vote,
    upsert: ({ create }: any) => { vote = { rating: create.rating, reasons: create.reasons }; return { id: 'f-1', ...vote } }, // eslint-disable-line @typescript-eslint/no-explicit-any
  },
  notification: { createMany: ({ data }) => { notices.push(...data); return { count: data.length } } },
}
const prisma = new Proxy({}, {
  get: (_t, table: string) => new Proxy({}, {
    get: (_u, action: string) => async (a: unknown) => {
      const known = tables[table]?.[action]
      return known ? known(a) : /Many|groupBy/.test(action) ? [] : action === 'count' ? 0 : null
    },
  }),
})

/* eslint-disable @typescript-eslint/no-explicit-any */
let NextRequest: any, signToken: any, page: any, picture: any, message: any, whatsapp: any

before(async () => {
  Object.assign(process.env, {
    ...ENV, JWT_SECRET: 'only-for-these-tests-0123456789abcdef', ASSISTANT_ENABLED: 'true', OPENAI_API_KEY: 'test',
    TRIJYA_NAS_BASE_URL: 'https://nas.example', NAS_ORG_ID: 'org-a', BYLAWS_INDEXING_ENABLED: 'true', RAG_INDEXING_ENABLED: 'true',
    QDRANT_URL: 'https://qdrant.example', HF_API_KEY: 'test', WA_BRIDGE_URL: 'https://bridge.example', WA_BRIDGE_SECRET: 'test', NEXT_PUBLIC_APP_URL: 'https://app.example',
  })
  delete process.env.DATABASE_URL
  delete process.env.RAG_CLARIFY_V2
  ;(globalThis as { prisma?: unknown }).prisma = prisma
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url)
    if (u.startsWith('https://door.example/')) return door.fetch(u, init)
    if (u.startsWith('https://bridge.example/send')) { sent.push(JSON.parse(String(init?.body))); return Response.json({ ok: true }) }
    strangers.push(u)
    throw new TypeError('no network in tests')
  }) as typeof fetch
  ;({ NextRequest } = await import('next/server'))
  ;({ signToken } = await import('../../../lib/auth'))
  page = await import('../../../app/api/forge-door/page/route')
  picture = await import('../../../app/api/forge-door/picture/route')
  message = await import('../../../app/api/assistant/message/route')
  whatsapp = await import('../../../lib/assistant/whatsapp-handler')
})
beforeEach(() => {
  Object.assign(process.env, ENV)
  messages = []; notices = []; vote = null; sent = []; strangers = []; external = false; door = fakeDoor()
})
after(() => {
  globalThis.fetch = OLD_FETCH
  delete (globalThis as { prisma?: unknown }).prisma
  for (const k of Object.keys(process.env)) if (!(k in OLD_ENV)) delete process.env[k]
  Object.assign(process.env, OLD_ENV)
})

const cookie = (organizationId: string, more: Row = {}) =>
  `forge-token=${signToken({ userId: 'u-1', email: 'person@example.invalid', role: 'EMPLOYEE', organizationId, isOnboarding: false, mustChangePassword: false, ...more })}`
const openPage = (query: string, headers: Record<string, string> = {}): Promise<Response> =>
  page.GET(new NextRequest(`https://app.example/api/forge-door/page?${query}`, { headers }))

async function ask(content: string, organizationId = 'org-a'): Promise<{ raw: string; frames: Row[] }> {
  const res: Response = await message.POST(new NextRequest('https://app.example/api/assistant/message', {
    method: 'POST', headers: { cookie: cookie(organizationId), 'content-type': 'application/json' }, body: JSON.stringify({ conversationId: 'c-1', content }),
  }))
  assert.equal(res.status, 200)
  const raw = await res.text()
  return { raw, frames: raw.trim().split('\n').map((l) => JSON.parse(l) as Row) }
}

test('the new pages of the app: nobody without a session, no client account, no organisation without an entry', async () => {
  const states = await import('../../../app/api/forge-door/states/route')
  const words = await import('../../../app/api/forge-door/words/route')
  const save = await import('../../../app/api/forge-door/save/route')
  const area = await import('../../../app/api/forge-door/area-statement/route')
  const req = (headers: Record<string, string>) => new NextRequest('https://app.example/api/forge-door/x', { method: 'POST', headers, body: JSON.stringify({ text: 'an answer' }) })
  for (const route of [states.GET, words.GET, words.POST, save.POST, area.POST]) {
    external = false
    assert.equal((await route(req({}))).status, 401)
    assert.equal((await route(req({ cookie: cookie('org-c') }))).status, 404)
    external = true
    assert.equal((await route(req({ cookie: cookie('org-a', { isExternal: true }) }))).status, 403)
  }
  assert.equal(door.seen.length, 0)
})

test('a wrong figure tells the admins once per new vote, and nobody while the switch is off', async () => {
  const route = await import('../../../app/api/assistant/feedback/route')
  const down = async (): Promise<number> => (await route.POST(new NextRequest('https://app.example/api/assistant/feedback', {
    method: 'POST', headers: { cookie: cookie('org-a'), 'content-type': 'application/json' }, body: JSON.stringify({ queryLogId: '11111111-2222-4333-8444-555555555555', rating: 'down', reasons: ['wrong_figure'] }),
  }))).status
  process.env.FORGE_DOOR = 'off'
  assert.equal(await down(), 200)
  assert.equal(notices.length, 0)
  process.env.FORGE_DOOR = 'on'
  vote = null
  assert.equal(await down(), 200)
  assert.equal(await down(), 200)
  assert.equal(notices.length, 1)
})

test('with the switch off the new system shows itself nowhere', async () => {
  const on = await import('../../../app/api/forge-door/on/route')
  const said = async (): Promise<unknown> => ((await (await on.GET(new NextRequest('https://app.example/api/forge-door/on', { headers: { cookie: cookie('org-a') } }))).json()) as { data: unknown }).data
  assert.deepEqual(await said(), { on: true })
  process.env.FORGE_DOOR = 'off'
  assert.deepEqual(await said(), { on: false })
  const cron = await import('../../../app/api/cron/forge-rules-changed/route')
  process.env.CRON_SECRET = 'made-up-cron-secret'
  const ran = await cron.POST(new NextRequest('https://app.example/api/cron/forge-rules-changed', { method: 'POST', headers: { 'x-cron-secret': 'made-up-cron-secret' } }))
  assert.match(await ran.text(), /off/)
  assert.equal(notices.length + door.seen.length, 0)
})

test('page: nobody without a session, nobody of an organisation without an entry, no client, and the door is not even asked', async () => {
  const good = 'origin=law&piece=41&page=12'
  assert.equal((await openPage(good)).status, 401)
  assert.equal((await openPage(good, { cookie: 'forge-token=made-up' })).status, 401)
  assert.equal((await openPage(good, { cookie: cookie('org-c') })).status, 403)
  assert.equal((await openPage(good, { cookie: cookie('org-a', { isExternal: true }) })).status, 403)
  process.env.FORGE_DOOR = 'off'
  assert.equal((await openPage(good, { cookie: cookie('org-a') })).status, 403)
  assert.equal(door.seen.length, 0)
})

test('page: the picture for the person and firm of the session, private and not stored', async () => {
  const res = await openPage('origin=office&piece=41&page=12&firm=firm_two', { cookie: cookie('org-a') })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'image/png')
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal((await res.arrayBuffer()).byteLength, 4)
  assert.equal(door.seen[0]!.firm, 'firm_one', 'a firm in the link counts for nothing')
  assert.deepEqual(door.seen[0]!.body, { readers: [{ user: 'u-1', groups: ['staff'], shut: [] }], origin: 'office', piece: 41, page: 12 })
})

test('picture: only for a person of the firm; the engine is told who looks', async () => {
  const open = (query: string, headers: Record<string, string> = {}): Promise<Response> => picture.GET(new NextRequest(`https://app.example/api/forge-door/picture?${query}`, { headers }))
  assert.equal((await open('picture=5')).status, 401)
  assert.equal((await open('picture=5', { cookie: cookie('org-c') })).status, 403)
  assert.equal((await open('picture=5', { cookie: cookie('org-a', { isExternal: true }) })).status, 403)
  for (const bad of ['', 'picture=-1', 'picture=5;6']) assert.equal((await open(bad, { cookie: cookie('org-a') })).status, 400)
  assert.equal(door.seen.length, 0)
  const res = await open('picture=5&firm=firm_two', { cookie: cookie('org-a') })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'image/jpeg')
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal(door.seen[0]!.firm, 'firm_one')
  assert.deepEqual(door.seen[0]!.body, { readers: [{ user: 'u-1', groups: ['staff'], shut: [] }], picture: 5 })
  door = fakeDoor(undefined, { '/v1/picture': () => new Response('{"detail":"inner words"}', { status: 404 }) })
  assert.equal((await open('picture=5', { cookie: cookie('org-a') })).status, 404)
})

test('page: a file that stays on the office drive is opened by the route of the drive, at its page', async () => {
  const me = { cookie: cookie('org-a') }
  const drive = (file: unknown) => fakeDoor(undefined, { '/v1/page': () => new Response(JSON.stringify({ file }), { status: 200, headers: { 'content-type': 'application/json' } }) })
  door = drive({ server: 'DRIVE1', path: '/Work/Lake & house/a b.pdf', page: 3 })
  const res = await openPage('origin=office&piece=41', me)
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), '/api/nas/download?server=DRIVE1&path=%2FWork%2FLake%20%26%20house%2Fa%20b.pdf&inline=1#page=3')
  for (const bad of [null, {}, { server: 'DRIVE1', path: 'https://else.example/x' }, { server: '', path: '/a' }]) {
    door = drive(bad)
    assert.equal((await openPage('origin=office&piece=41', me)).status, 502)
  }
})

test('page: a wrong link, a page that is not open to the person, a door that is away', async () => {
  const me = { cookie: cookie('org-a') }
  for (const bad of ['', 'origin=sum&piece=1', 'origin=law', 'origin=law&piece=-1', 'origin=law&piece=1&page=0', 'origin=law&piece=1;2', 'origin=../x&piece=1']) assert.equal((await openPage(bad, me)).status, 400, bad)
  assert.equal(door.seen.length, 0)
  for (const [status, ours] of [[404, 404], [429, 503], [401, 502], [502, 502], [500, 502]] as const) {
    door = fakeDoor(undefined, { '/v1/page': () => new Response('{"detail":"inner words"}', { status }) })
    const res = await openPage('origin=law&piece=1', me)
    assert.equal(res.status, ours)
    assert.ok(!(await res.text()).includes('inner words'))
  }
})

test('chat, switch on: steps while it works, then the answer, stored with its place', async () => {
  door = fakeDoor([{ state: 'working', steps: ['papers of Dehradun'] }, { state: 'done', steps: [], reply: reply() }])
  const { frames } = await ask(NO_PLACE)
  assert.deepEqual(frames.map((f) => f.type), ['start', 'progress', 'text', 'done'])
  assert.deepEqual(frames[1]!.steps, ['papers of Dehradun'])
  assert.match(String(frames[2]!.delta), /^Leave 3 m open in front\.[\s\S]*\/api\/forge-door\/page\?origin=law/)
  assert.equal(frames[3]!.provider, 'door')
  assert.match(String(frames[3]!.queryLogId), /^[0-9a-f-]{36}$/)
  assert.equal(messages[0]!.content, frames[2]!.delta)
  assert.deepEqual(strangers, [], 'the present search was not asked')

  door = fakeDoor()
  await ask('and for commercial?')
  assert.deepEqual((door.seen[0]!.body as { place?: unknown }).place, { number: 5, name: 'Dehradun', not_held: '' }, 'read back from what was stored')
})

test('chat: a part of the engine is down: one honest line, no thumbs, no other search', async () => {
  door = fakeDoor([{ state: 'failed', steps: [], code: 'broken', why: 'x' }])
  const { frames } = await ask(NO_PLACE)
  assert.deepEqual(frames.map((f) => f.type), ['start', 'text', 'done'])
  assert.match(String(frames[1]!.delta), /not working right now.*try again/)
  assert.equal('queryLogId' in frames[2]!, false)
  assert.deepEqual(strangers, [])
})

test('chat: switch off or no entry streams exactly what it streams today', async () => {
  process.env.FORGE_DOOR = 'off'
  const today = await ask(NO_PLACE)
  assert.deepEqual(today.frames.map((f) => f.type), ['start', 'text', 'done'])
  assert.equal(today.frames[2]!.provider, 'rule')
  assert.equal(door.seen.length, 0)

  delete process.env.FORGE_DOOR
  messages = []
  assert.equal((await ask(NO_PLACE)).raw, today.raw)

  Object.assign(process.env, ENV, { FORGE_DOOR_FIRMS: JSON.stringify({ 'org-b': { firm: 'firm_two', key: 'key-of-firm-two-for-tests' } }) })
  messages = []
  assert.equal((await ask(NO_PLACE)).raw, today.raw)
  assert.equal(door.seen.length, 0)
})

test('chat, switch on: a door in trouble is said, and the old library is not asked', async () => {
  for (const trouble of [503, 429, 401, 500]) {
    door = fakeDoor(undefined, { '/v1/start': () => new Response('{}', { status: trouble }) })
    messages = []
    const { frames } = await ask(NO_PLACE)
    assert.deepEqual(frames.map((f) => f.type), ['start', 'text', 'done'])
    assert.equal(frames[1]!.delta, 'The library cannot be reached right now. Please try again in a few minutes.')
    assert.equal('queryLogId' in frames[2]!, false)
    assert.equal(messages[0]!.model, 'forge-door')
    assert.equal(door.seen.length, 1)
  }
  assert.deepEqual(strangers, [])
})

test('chat, switch on: a question the door does not take never reaches the old library either', async () => {
  await ask('thanks, and good morning')
  assert.equal(door.seen.length, 0)
  assert.deepEqual(strangers.filter((u) => /qdrant|embed|huggingface|\/rag/.test(u)), [])
})

const wa = (body: string, more: Row = {}) => whatsapp.handleIncomingWhatsapp({ from: '911234567890@c.us', chatJid: '911234567890@c.us', body, isGroup: false, pushName: 'x', timestamp: 0, ...more })

test('WhatsApp: a direct chat gets the answer in plain words with whole links', async () => {
  assert.equal((await wa(NO_PLACE)).reason, 'replied')
  assert.equal(sent.length, 1)
  assert.match(sent[0]!.message, /^Leave 3 m open in front\.[\s\S]*https:\/\/app\.example\/api\/forge-door\/page\?origin=law&piece=41&page=12/)
  assert.ok(!sent[0]!.message.includes('**'))
  assert.equal(messages[0]!.model, 'forge-door')
})

test('WhatsApp: never in a group, never for a client, never with the switch off', async () => {
  await wa(`forgie ${NO_PLACE}`, { isGroup: true, chatJid: 'group@g.us' })
  external = true
  await wa(NO_PLACE)
  external = false
  process.env.FORGE_DOOR = 'off'
  await wa(NO_PLACE)
  assert.equal(door.seen.length, 0)
})

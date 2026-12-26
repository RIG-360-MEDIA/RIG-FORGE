// Every place of the app that read or filled the old library, on the real routes
// with the switch on: it uses the door, says so when the door is away, and never
// asks any other host. The office drive is the one other address that may be used.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { ENV, fakeDoor, reply, type FakeDoor } from './fake-door'

type Row = Record<string, unknown>
const OLD_ENV = { ...process.env }
const OLD_FETCH = globalThis.fetch
const LIBRARY = { name: 'law_test', states: 2 }
const AWAY = 'The library cannot be reached right now. Please try again in a few minutes.'

let role = 'EMPLOYEE'
let door: FakeDoor = fakeDoor()
let strangers: string[] = []
let drive: string[] = []
let wrote: string[] = []
let policies: Row[] = []
let file: Buffer = Buffer.from('')

const prisma = new Proxy({}, {
  get: (_t, table: string) => new Proxy({}, {
    get: (_u, action: string) => async (a: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (/create|update|upsert|delete/.test(action) && table !== 'ragQueryLog') wrote.push(`${table}.${action}`)
      if (table === 'user') return { id: a?.where?.id ?? 'u-1', role, isActive: true, organizationId: 'org-a', customRole: null, customRoleId: null }
      if (/polic/i.test(table) && action === 'findMany') return policies
      return /Many|groupBy/.test(action) ? [] : action === 'count' ? (table === 'ragQueryLog' ? 1 : 0) : action === 'create' ? {} : null
    },
  }),
})

const passage = (more: Row = {}): Row => ({
  origin: 'law', piece: 41, paper: 'Building Rules', page: 12, spots: [], dated: '2021-05-01', clause: '4.2', project: '', standing: 'counts today', place: 'Uttarakhand', read_from: 'text',
  heading: 'Setbacks', body: 'The front set back is 3.00 m. FAR 1.5, parking 2 ECS, a kiosk.', kind: 'text', code: 'latest', only_in: null, changed: false, ...more,
})
const paper = (number: number, title: string, more: Row = {}): Row => ({ paper: number, title, of_place: 'Uttarakhand', place: 5, state: 'Uttarakhand', role: 'rules', code: 'latest', standing: 'counts today', dated: '2021-05-01', first: 1, last: 50, ...more })
const json = (body: unknown, status = 200) => () => Response.json(body, { status })
const found = (more: Row = {}) => json({ library: LIBRARY, place: 'Uttarakhand', held: true, passages: [passage(), passage({ piece: 42, code: 'draft', standing: 'a draft' })], ...more })
const SHEET = 'Item,Area\nFlat A,100\nFlat B,50\nTOTAL,150\n'

/* eslint-disable @typescript-eslint/no-explicit-any */
let NextRequest: any, signToken: any
const route = (path: string): Promise<any> => import(`../../../app/api/${path}/route`)
/* eslint-enable @typescript-eslint/no-explicit-any */

before(async () => {
  Object.assign(process.env, {
    ...ENV, JWT_SECRET: 'only-for-these-tests-0123456789abcdef', ASSISTANT_ENABLED: 'true', OPENAI_API_KEY: 'test', CRON_SECRET: 'cron-for-tests',
    TRIJYA_NAS_BASE_URL: 'https://nas.example', NAS_ORG_ID: 'org-a', BYLAWS_INDEXING_ENABLED: 'true', RAG_INDEXING_ENABLED: 'true',
    QDRANT_URL: 'https://qdrant.example', HF_API_KEY: 'test', NAS_INDEX_FOLDERS: 'box:/projects',
    HF_EMBEDDING_MODEL: 'test', HF_EMBEDDING_DIM: '1024', QDRANT_COLLECTION: 'files_test', QDRANT_BYLAWS_COLLECTION: 'bylaws_test',
  })
  delete process.env.DATABASE_URL
  ;(globalThis as { prisma?: unknown }).prisma = prisma
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url)
    if (u.startsWith('https://door.example/')) return door.fetch(u, init)
    const at = u.startsWith('https://nas.example') ? new URL(u).pathname : ''
    if (['/download', '/upload', '/locate'].includes(at)) {
      drive.push(at)
      return at === '/download' ? new Response(new Uint8Array(file)) : Response.json(at === '/upload' ? { ok: true, path: '/projects/new.pdf' } : { page: 3, pageCount: 9, pageText: 'text of page 3' })
    }
    strangers.push(u)
    throw new TypeError('no network in tests')
  }) as typeof fetch
  ;({ NextRequest } = await import('next/server'))
  ;({ signToken } = await import('../../../lib/auth'))
})
beforeEach(async () => {
  Object.assign(process.env, ENV)
  delete process.env.FORGE_DOOR_LIBRARY
  role = 'EMPLOYEE'; strangers = []; drive = []; wrote = []; policies = []; file = Buffer.from('')
  door = fakeDoor()
  ;(await import('../../../lib/nas/folder-access')).invalidateFolderPolicies('org-a')
})
after(() => {
  globalThis.fetch = OLD_FETCH
  delete (globalThis as { prisma?: unknown }).prisma
  for (const k of Object.keys(process.env)) if (!(k in OLD_ENV)) delete process.env[k]
  Object.assign(process.env, OLD_ENV)
})

let person = 0 // each call by somebody else, so no rate limit is met
function request(path: string, method = 'GET', body?: unknown): unknown {
  const token = signToken({ userId: `u-${++person}`, email: 'person@example.invalid', role, organizationId: 'org-a', isOnboarding: false, mustChangePassword: false })
  const form = body instanceof FormData
  return new NextRequest(`https://app.example/api/${path}`, {
    method, headers: { cookie: `forge-token=${token}`, 'x-cron-secret': 'cron-for-tests', authorization: 'Bearer cron-for-tests', ...(form || body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  })
}
async function call(path: string, method = 'GET', body?: unknown): Promise<{ status: number; data: any; error?: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res: Response = await (await route(path.split('?')[0]!))[method](request(path, method, body))
  const j = await res.json()
  return { status: res.status, data: j.data ?? j, error: j.error }
}
async function answer(body: Row): Promise<Row[]> {
  const res: Response = await (await route('nas/bylaws/answer')).POST(request('nas/bylaws/answer', 'POST', body))
  assert.equal(res.status, 200)
  return (await res.text()).trim().split('\n').map((l) => JSON.parse(l) as Row)
}
const onlyTheDoor = () => { assert.deepEqual(strangers, []); assert.deepEqual(wrote, []) }

test('the Bylaws tab: matches first, then the answer of the new library with its pages', async () => {
  door = fakeDoor([{ state: 'working', steps: ['Reading the rules'] }, { state: 'done', steps: [], reply: reply({ library: LIBRARY, note: 'The papers were sorted by AI, not checked by a person.' }) }], { '/v1/search': found() })
  const frames = await answer({ query: 'front setback', state: 'Uttarakhand' })
  assert.deepEqual(frames.map((f) => f.type), ['matches', 'status', 'text', 'sources', 'done'])
  const matches = frames[0]!.matches as Row[]
  assert.equal(matches[0]!.pageUrl, '/api/forge-door/page?origin=law&piece=41&page=12')
  assert.equal(matches[1]!.note, 'a draft')
  assert.equal('score' in matches[0]!, false)
  assert.match(String(frames[2]!.delta), /Leave 3 m open in front\.[\s\S]*sorted by AI, not checked by a person/)
  assert.doesNotMatch(String(frames[2]!.delta), /\*\*Sources\*\*/)
  assert.equal((frames[3]!.sources as Row[])[0]!.quote, 'front set back 3.00 m')
  assert.equal(typeof frames[4]!.queryLogId, 'string')
  const start = door.seen.find((s) => s.path === '/v1/start')!.body
  assert.deepEqual([start.place, start.rules_only], [{ name: 'Uttarakhand' }, true])
  onlyTheDoor()
})

test('the Central tab asks for the rules of the country only', async () => {
  door = fakeDoor(undefined, { '/v1/search': found({ place: 'India' }) })
  await answer({ query: 'stair width', area: 'central' })
  assert.deepEqual(door.seen.filter((s) => ['/v1/search', '/v1/start'].includes(s.path)).map((s) => s.body.place), [{ country: true }, { country: true }])
  onlyTheDoor()
})

test('a state that is not held yet is said, not hidden', async () => {
  const none = reply({ status: 'not_found', parts: [], text: 'Not found.', held: false, library: LIBRARY, place: { number: 9, name: 'Goa', not_held: '' } })
  door = fakeDoor([{ state: 'done', steps: [], reply: none }], { '/v1/search': found({ held: false, passages: [], place: 'Goa' }) })
  const frames = await answer({ query: 'front setback', state: 'Goa' })
  assert.deepEqual(frames.map((f) => f.type), ['matches', 'notfound', 'text', 'done'])
  assert.match(String(frames[2]!.delta), /holds no papers for Goa yet/)
})

test('the door dies between the passages and the answer: said, never "not found"', async () => {
  door = fakeDoor([], { '/v1/search': found(), '/v1/start': json({}, 502) })
  const frames = await answer({ query: 'front setback', state: 'Uttarakhand' })
  assert.deepEqual(frames.map((f) => f.type), ['matches', 'text', 'done'])
  assert.equal(frames[1]!.delta, AWAY)
  assert.equal(frames[2]!.queryLogId, null)
  onlyTheDoor()
})

test('states, papers and central papers come from the new library', async () => {
  const state = (name: string, papers: number) => ({ name, papers, score: null, gaps: [] })
  const old = paper(8, 'Building Rules 2016', { code: 'replaced', standing: 'replaced by: Building Rules 2021', dated: '2016-02-01' })
  const country = paper(9, 'National Code', { of_place: 'India', state: 'India', place: 1 })
  door = fakeDoor(undefined, {
    '/v1/states': json({ library: LIBRARY, states: [state('Uttarakhand', 12), state('Goa', 0)] }),
    '/v1/papers': json({ library: LIBRARY, place: 'x', papers: [old, paper(7, 'Building Rules 2021'), country] }),
  })
  assert.deepEqual((await call('nas/bylaws/states')).data, { states: ['Uttarakhand', 'Goa'], withBylaws: ['Uttarakhand'] })
  const all = (await call('nas/bylaws/documents?area=all-states')).data.documents as Row[]
  assert.deepEqual(all.map((d) => [d.path, d.latest, d.superseded, d.supersededBy]), [['law-7-5', true, false, null], ['law-8-5', false, true, 'Building Rules 2021']])
  await call('nas/bylaws/documents?state=Uttarakhand')
  await call('nas/bylaws/central')
  assert.deepEqual(door.seen.filter((s) => s.path === '/v1/papers').map((s) => s.body.place), [undefined, { name: 'Uttarakhand' }, { country: true }])
  onlyTheDoor()
})

test('comparing versions reads both papers through the door, all pages once', async () => {
  const old = paper(8, 'Building Rules 2016', { code: 'replaced', standing: 'replaced by: Building Rules 2021', dated: '2016-02-01' })
  const pages: Row[] = []
  door = fakeDoor(undefined, { '/v1/papers': json({ library: LIBRARY, place: 'x', papers: [paper(7, 'Building Rules 2021'), old, paper(6, 'Lift Act')] }) })
  const inner = door.fetch
  door = { ...door, fetch: async (url, init) => {
    if (!url.endsWith('/v1/paper')) return inner(url, init)
    const b = JSON.parse(String(init?.body)) as Row
    pages.push(b)
    const n = b.paper === 7 ? 4 : 3
    return Response.json({ first: b.first, last: b.last, cut: false, passages: [passage({ piece: Number(b.paper) * 100, body: `The front set back is ${n}.00 m in every case.` }), passage({ piece: Number(b.paper) * 100 + Number(b.first), body: `Pages from ${b.first} on are the same in both.` })] })
  } }
  const family = (await call('redline/family?path=law-8-5')).data
  assert.equal(family.document.status, 'superseded')
  assert.deepEqual(family.family.map((d: Row) => d.id), ['law-7-5'])
  const got = (await call('redline?a=law-7-5&b=law-8-5')).data
  assert.deepEqual([got.older.id, got.newer.id, got.passages], ['law-8-5', 'law-7-5', [3, 3]])
  assert.deepEqual(pages.map((p) => [p.paper, p.first, p.last]), [[8, 1, 40], [8, 41, 50], [7, 1, 40], [7, 41, 50]])
  assert.equal(got.numbers.length, 1)
  assert.equal((await call('redline/family?path=/old/path.pdf')).status, 404)
  onlyTheDoor()
})

test('search inside files: the rules of the app for folders and identity papers come on top', async () => {
  const hit = (path: string, body = 'Client number 1234 5678 9012') => ({ ...passage({ origin: 'office', paper: path.split('/').pop(), body, code: 'office' }), file: { server: 'box', path } })
  door = fakeDoor(undefined, { '/v1/files': json({ files: [hit('/projects/letter.pdf', 'The slab is 150 mm.'), hit('/projects/aadhaar card.pdf')] }) })
  const got = await call('nas/content-search', 'POST', { query: 'slab', limit: 5 })
  assert.deepEqual(got.data.matches.map((m: Row) => [m.server, m.path, m.excerpt]), [['box', '/projects/letter.pdf', 'The slab is 150 mm.']])
  assert.equal(door.seen[0]!.body.how_many, 5)
  onlyTheDoor()
})

test('the area check reads the sheet itself from the office drive', async () => {
  file = Buffer.from(`# Sheet: One\n${SHEET}`)
  const got = await call('area-check?server=box&path=/projects/areas.csv')
  assert.equal(got.status, 200)
  assert.deepEqual([got.data.fileName, got.data.checked, got.data.wrong, drive], ['areas.csv', 1, 0, ['/download']])
  assert.equal(door.seen.length, 0)
  onlyTheDoor()
})

test('a source link of an older answer shows its own lines and page without the old library', async () => {
  const got = await call('nas/source?c=nas&s=box&p=/projects/a.pdf&i=3&k=The+front+set+back+is+3.00+m+on+every+plot')
  assert.deepEqual([got.data.passage, got.data.page], ['The front set back is 3.00 m on every plot', 3])
  assert.equal((await call('nas/source?c=nas&s=box&p=/projects/a.pdf&i=3')).status, 404)
  onlyTheDoor()
})

test('an upload is saved, the old library is not filled, and the person is told', async () => {
  const form = new FormData()
  form.append('file', new File(['%PDF'], 'new.pdf'))
  const got = await call('nas/upload?server=box&path=/projects', 'POST', form)
  assert.equal(got.status, 200)
  assert.match(got.data.note, /after the next intake/)
  assert.deepEqual(drive, ['/upload'])
  onlyTheDoor()
})

test('old refill jobs do nothing', async () => {
  role = 'ADMIN'
  for (const path of ['nas/reindex', 'nas/bylaws/reindex']) for (const how of ['GET', 'POST']) assert.equal((await call(path, how)).status, 409, `${how} ${path}`)
  for (const path of ['cron/bylaws-sync', 'cron/rag-retry', 'cron/rag-stale-sweep']) assert.match((await call(path, 'POST')).data.skipped, /new library is on/)
  assert.equal(door.seen.length, 0)
  onlyTheDoor()
})

test('the health checks look at the new library, and fail when it is empty or away', async () => {
  const states = json({ library: LIBRARY, states: [{ name: 'Uttarakhand', papers: 3, score: null }] })
  door = fakeDoor(undefined, { '/v1/states': states, '/v1/search': found() })
  const good = await call('health/search')
  assert.deepEqual([good.status, good.data.engine, good.data.library.held], [200, 'forge-door', 1])
  const recall = await call('health/recall')
  assert.deepEqual([recall.status, recall.data.hits], [200, 6])
  door = fakeDoor(undefined, { '/v1/states': json({}, 502), '/v1/search': found({ library: { name: 'law_test', states: 0 } }) })
  assert.equal((await call('health/search')).status, 503)
  assert.deepEqual([(await call('health/recall')).data.hits], [0])
  onlyTheDoor()
})

test('the door is away, or holds the wrong library: each screen says so, nobody else is asked', async () => {
  const screens: Array<[string, string, unknown?]> = [
    ['nas/bylaws/answer', 'POST', { query: 'front setback' }], ['nas/bylaws/search', 'POST', { query: 'front setback' }], ['nas/bylaws/states', 'GET'], ['nas/bylaws/documents', 'GET'],
    ['nas/bylaws/central', 'GET'], ['redline?a=law-7-5&b=law-8-5', 'GET'], ['redline/family?path=law-8-5', 'GET'],
  ]
  const gone = Object.fromEntries(['search', 'states', 'papers', 'files'].map((p) => [`/v1/${p}`, json({}, 530)]))
  door = fakeDoor(undefined, gone)
  for (const [path, how, body] of [...screens, ['nas/content-search', 'POST', { query: 'slab' }] as [string, string, unknown]]) {
    const got = await call(path, how, body)
    assert.deepEqual([got.status, got.error], [503, AWAY], path)
  }
  process.env.FORGE_DOOR_LIBRARY = 'law_live'
  door = fakeDoor(undefined, { '/v1/search': found(), '/v1/states': json({ library: LIBRARY, states: [{ name: 'Uttarakhand', papers: 3, score: null }] }), '/v1/papers': json({ library: LIBRARY, place: 'x', papers: [paper(7, 'Building Rules')] }) })
  for (const [path, how, body] of screens) {
    const got = await call(path, how, body)
    assert.deepEqual([got.status, got.error], [503, AWAY], path)
  }
  onlyTheDoor()
})

test('the tools of the assistant and the coworkers', async () => {
  const { runWithOrg } = await import('../../../lib/tenant-context')
  const { buildBylawsTools } = await import('../../../lib/assistant/tools/bylaws')
  const { buildNasTools } = await import('../../../lib/assistant/tools/nas')
  const { withoutOfficeSearch } = await import('../../../lib/rag/forge-door/tools')
  const run = (tool: any, query: string): Promise<any> => runWithOrg('org-a', () => tool.execute({ query, limit: 4 }, { toolCallId: 't', messages: [] })) // eslint-disable-line @typescript-eslint/no-explicit-any
  const rules = buildBylawsTools({ userId: 'u-9' }).bylaws_search
  const files = buildNasTools({ userId: 'u-9' })
  door = fakeDoor(undefined, { '/v1/search': found(), '/v1/files': json({ files: [{ ...passage({ origin: 'office', paper: 'a.pdf', body: 'slab' }), file: { server: 'box', path: '/projects/a.pdf' } }] }) })
  const got = await run(rules, 'front setback')
  assert.equal(got.matches.length, 1, 'a draft is no rule that counts')
  assert.match(got.note, /sorted by AI, not checked by a person/)
  assert.equal(got.matches[0].link, '/api/forge-door/page?origin=law&piece=41&page=12')
  assert.equal((await run(files.nas_semantic_search, 'slab')).matches[0].path, '/projects/a.pdf')
  assert.deepEqual(door.seen.map((s) => (s.body.readers as Row[])[0]!.user), ['u-9', 'u-9'])
  door = fakeDoor(undefined, { '/v1/search': json({}, 503), '/v1/files': json({}, 503) })
  assert.deepEqual([await run(rules, 'x'), await run(files.nas_semantic_search, 'x')], [{ error: AWAY }, { error: AWAY }])
  assert.equal('nas_semantic_search' in withoutOfficeSearch(files, true), false)
  assert.equal(withoutOfficeSearch(files, false), files)
  onlyTheDoor()
})

test('switch off: the door is never asked, the old library is', async () => {
  process.env.FORGE_DOOR = 'off'
  for (const [path, how] of [['nas/bylaws/states', 'GET'], ['nas/bylaws/central', 'GET'], ['area-check?server=box&path=/projects/a.xlsx', 'GET']]) {
    strangers = []
    const got = await call(path!, how)
    assert.ok(got.status >= 500 && got.error !== AWAY, path)
    assert.ok(strangers.some((u) => u.startsWith('https://qdrant.example')), path)
  }
  assert.equal(door.seen.length, 0)
})

// The list the backup box reads to copy chat pictures and files: who may read it,
// that paging reaches everything, and that it carries keys and links only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'

import type { NextRequest } from 'next/server'

type Row = Record<string, unknown> & { id: string }
type Args = { where: Record<string, unknown> & { id?: { gt: string } }; select: Record<string, boolean>; orderBy: unknown; take: number }

const SECRET = 'media-only-for-this-test'
const GENERAL = 'general-only-for-this-test'
const HOST = 'media.test.invalid'
const SIGNING = 'signing-only-for-this-test'
const rows: { chatMessage: Row[]; conversation: Row[]; issue: Row[] } = { chatMessage: [], conversation: [], issue: [] }
const asked: Array<{ table: string; args: Args; unscoped: boolean }> = []

async function load() {
  Object.assign(process.env, { CRON_SECRET: GENERAL, MEDIA_BACKUP_SECRET: SECRET, R2_PUBLIC_HOST: HOST, R2_SIGNING_SECRET: SIGNING })
  const { isOrgScopeDisabled } = await import('../../lib/tenant-context')
  const table = (name: keyof typeof rows) => ({
    // Only what the route relies on: rows after the cursor, in id order, `take` of them.
    findMany: async (args: Args) => {
      asked.push({ table: name, args, unscoped: isOrgScopeDisabled() })
      const after = args.where.id?.gt ?? ''
      return rows[name].filter((r) => r.id > after).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, args.take)
    },
  })
  ;(globalThis as unknown as { prisma: unknown }).prisma = {
    chatMessage: table('chatMessage'), conversation: table('conversation'), issue: table('issue'),
  }
  const { GET } = await import('../../app/api/cron/media-manifest/route')
  const { NextRequest: Real } = await import('next/server')
  return async (query = '', secret: string | null = SECRET) => {
    const req = new Real(`https://forge.test.invalid/api/cron/media-manifest${query}`, { headers: secret ? { 'x-media-backup-secret': secret } : {} })
    const res = await GET(req as NextRequest)
    return { res, body: (await res.json()) as { data: { items: Array<{ key: string; url: string }>; nextCursor: string | null } | null; error: string | null } }
  }
}

function fill() {
  rows.chatMessage = [1, 2, 3, 4, 5].map((n) => ({ id: `m${n}`, content: `/api/chat/media/messages/c1/${n}-ab.jpg` }))
  rows.conversation = [{ id: 'c1', imageUrl: '/api/chat/media/groups/c1/9.png' }, { id: 'c2', imageUrl: 'https://old.example.invalid/x.png' }]
  rows.issue = [{ id: 'i1', imageUrl: '/api/issues/media/issues/org-a/i1.png' }]
  asked.length = 0
}

async function all(get: Awaited<ReturnType<typeof load>>, limit: number) {
  const items: Array<{ key: string; url: string }> = []
  let cursor: string | null = ''
  let pages = 0
  while (cursor !== null) {
    const { res, body } = await get(`?limit=${limit}&cursor=${encodeURIComponent(cursor)}`)
    assert.equal(res.status, 200)
    assert.ok(body.data!.items.length <= limit)
    items.push(...body.data!.items)
    cursor = body.data!.nextCursor
    assert.ok(++pages < 50, 'paging never ends')
  }
  return items
}

test('media manifest: the general cron key, a short key or one key for both open nothing', async () => {
  const get = await load()
  fill()
  const { GET } = await import('../../app/api/cron/media-manifest/route')
  const { NextRequest: Real } = await import('next/server')
  const url = 'https://forge.test.invalid/api/cron/media-manifest'
  const refused = [
    new Real(url, { headers: { 'x-cron-secret': GENERAL } }),
    new Real(url, { headers: { 'x-media-backup-secret': GENERAL } }),
    new Real(`${url}?secret=${SECRET}`),
  ]
  for (const req of refused) assert.equal((await GET(req as NextRequest)).status, 401)
  for (const key of ['', 'short-key', GENERAL]) {
    process.env.MEDIA_BACKUP_SECRET = key
    assert.equal((await get('', key || null)).res.status, 401)
  }
  assert.equal(asked.length, 0)
})

test('media manifest: no or wrong secret gets nothing and the database is not asked', async () => {
  const get = await load()
  fill()
  for (const secret of [null, 'wrong-secret-of-a-kind']) {
    const { res, body } = await get('', secret)
    assert.equal(res.status, 401)
    assert.equal(body.data, null)
  }
  assert.equal(asked.length, 0)
})

test('media manifest: pages reach every stored object once, across all companies', async () => {
  const get = await load()
  fill()
  const items = await all(get, 2)
  assert.deepEqual(items.map((i) => i.key).sort(), [
    'groups/c1/9.png', 'issues/org-a/i1.png',
    ...[1, 2, 3, 4, 5].map((n) => `messages/c1/${n}-ab.jpg`),
  ])
  assert.ok(asked.every((a) => a.unscoped), 'a company filter would leave other companies without a copy')
})

test('media manifest: only keys and short-lived signed download links, never cached', async () => {
  const get = await load()
  fill()
  const { res, body } = await get()
  assert.match(res.headers.get('cache-control') ?? '', /no-store/)
  assert.equal(body.error, null)
  for (const item of body.data!.items) {
    assert.deepEqual(Object.keys(item).sort(), ['key', 'url'])
    const url = new URL(item.url)
    assert.equal(url.host, HOST)
    assert.equal(url.pathname.slice(1), item.key)
    const exp = Number(url.searchParams.get('exp'))
    assert.ok(exp > Date.now() && exp <= Date.now() + 3600_000, 'link lives at most an hour')
    assert.equal(url.searchParams.get('sig'), createHmac('sha256', SIGNING).update(`GET:${item.key}:${exp}`).digest('hex'))
  }
  assert.ok(!JSON.stringify(body).includes(SIGNING))
})

test('media manifest: deleted messages, typed text and odd paths are not listed; no names or text are read', async () => {
  const get = await load()
  fill()
  rows.chatMessage = [
    { id: 'a', content: '/api/chat/media/messages/c1/../../secret' },
    { id: 'b', content: '/api/chat/media/elsewhere/c1/x.jpg' },
    { id: 'c', content: 'hello' },
    { id: 'd', content: '/api/chat/media/messages/c1/ok.pdf?x=1' },
    { id: 'e', content: '/api/chat/media/messages/c1/ok.pdf' },
  ]
  const items = await all(get, 100)
  assert.deepEqual(items.map((i) => i.key).filter((k) => k.startsWith('messages/') || k.startsWith('elsewhere')), ['messages/c1/ok.pdf'])
  const messages = asked.find((a) => a.table === 'chatMessage')!.args
  assert.equal(messages.where.deletedAt, null)
  assert.deepEqual(messages.where.type, { in: ['IMAGE', 'FILE', 'AUDIO'] })
  assert.deepEqual(asked.map((a) => Object.keys(a.args.select).sort().join()), ['content,id', 'id,imageUrl', 'id,imageUrl'])
})

test('media manifest: a bad cursor is refused', async () => {
  const get = await load()
  fill()
  assert.equal((await get('?cursor=zzz')).res.status, 400)
})

// Gated alias swap (plan P2 ST2.07.02): refuses without the judge's PASS
// verdict for the gate, snapshots both collections, runs deploy-check, swaps
// in ONE atomic request, records the previous target; --back restores it and
// is never blocked (a rollback, 06 LG-3). Runs against a local HTTP stand-in
// for the Qdrant alias API (the container drill is ST2.07.02 VALIDATE).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { aliasSwap } from '../../scripts/ops/alias-swap.mjs'

interface Fake { url: string; aliases: Map<string, string>; collections: Set<string>; posts: Array<{ path: string; body: unknown }>; close: () => Promise<void> }

async function fakeQdrant(collections: string[], aliases: Record<string, string>): Promise<Fake> {
  const state = { aliases: new Map(Object.entries(aliases)), collections: new Set(collections), posts: [] as Array<{ path: string; body: unknown }> }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x')
      const send = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify(body)) }
      if (req.headers['api-key'] !== 'k') return send(403, { status: { error: 'forbidden' } })
      if (req.method === 'GET' && url.pathname === '/collections/aliases') {
        return send(200, { result: { aliases: [...state.aliases].map(([alias_name, collection_name]) => ({ alias_name, collection_name })) } })
      }
      const snap = url.pathname.match(/^\/collections\/([^/]+)\/snapshots$/)
      if (req.method === 'POST' && snap) {
        state.posts.push({ path: url.pathname, body: null })
        return state.collections.has(snap[1]!) ? send(200, { result: { name: `${snap[1]}-snap.snapshot` } }) : send(404, { status: { error: 'not found' } })
      }
      if (req.method === 'POST' && url.pathname === '/collections/aliases') {
        const body = JSON.parse(raw) as { actions: Array<Record<string, { alias_name: string; collection_name?: string }>> }
        state.posts.push({ path: url.pathname, body })
        const next = new Map(state.aliases)
        for (const a of body.actions) {
          if (a.delete_alias) next.delete(a.delete_alias.alias_name)
          if (a.create_alias) {
            if (!state.collections.has(a.create_alias.collection_name!)) return send(404, { status: { error: 'no collection' } })
            next.set(a.create_alias.alias_name, a.create_alias.collection_name!)
          }
        }
        state.aliases = next
        return send(200, { result: true })
      }
      const coll = url.pathname.match(/^\/collections\/([^/]+)$/)
      if (req.method === 'GET' && coll) return state.collections.has(coll[1]!) ? send(200, { result: { status: 'green' } }) : send(404, { status: { error: 'not found' } })
      send(404, { status: { error: 'no route' } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${port}`,
    get aliases() { return state.aliases }, collections: state.collections, posts: state.posts,
    // keep-alive sockets closed too: a next server may get the same port
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()) }),
  } as Fake
}

function tmp(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'alias-swap-')) }
function verdict(dir: string, v: object): string {
  const f = path.join(dir, 'verdict.json')
  fs.writeFileSync(f, JSON.stringify(v))
  return f
}
const OLD = 'bylaws__e5__struct__20261201'
const NEW = 'bylaws__e5__struct2__20261215'
const okCheck = async () => ({ ok: true, out: 'no reindex running' })
const failCheck = async () => ({ ok: false, out: 'REFUSE - a reindex is running' })

test('refuses without a PASS verdict for the gate', async () => {
  const q = await fakeQdrant([OLD, NEW], { bylaws_live: OLD })
  const dir = tmp()
  const base = { alias: 'bylaws_live', to: NEW, gate: 'G-S2.07', qdrantUrl: q.url, apiKey: 'k', logFile: path.join(dir, 'log.jsonl') }
  try {
    await assert.rejects(aliasSwap({ ...base }, { deployCheck: okCheck }), /verdict/)
    await assert.rejects(aliasSwap({ ...base, verdict: verdict(dir, { gate: 'G-S2.07', verdict: 'BLOCK' }) }, { deployCheck: okCheck }), /not PASS/)
    await assert.rejects(aliasSwap({ ...base, verdict: verdict(dir, { gate: 'G-P1', verdict: 'PASS' }) }, { deployCheck: okCheck }), /gate/)
    await assert.rejects(aliasSwap({ ...base, verdict: verdict(dir, { gate: 'G-S2.07', verdict: 'PASS', candidate: 'other' }) }, { deployCheck: okCheck }), /candidate/)
    assert.equal(q.aliases.get('bylaws_live'), OLD)
    assert.equal(q.posts.length, 0)
  } finally { await q.close() }
})

test('missing collection is an error and nothing is created', async () => {
  const q = await fakeQdrant([OLD], { bylaws_live: OLD })
  const dir = tmp()
  try {
    await assert.rejects(aliasSwap({ alias: 'bylaws_live', to: NEW, gate: 'G-S2.07', verdict: verdict(dir, { gate: 'G-S2.07', verdict: 'PASS' }), qdrantUrl: q.url, apiKey: 'k', logFile: path.join(dir, 'l') }, { deployCheck: okCheck }), /does not exist/)
    assert.equal(q.posts.length, 0)
    assert.equal(q.collections.has(NEW), false)
  } finally { await q.close() }
})

test('deploy-check refusal or a build lock blocks a forward swap', async () => {
  const q = await fakeQdrant([OLD, NEW], { bylaws_live: OLD })
  const dir = tmp()
  const opts = { alias: 'bylaws_live', to: NEW, gate: 'G-S2.07', verdict: verdict(dir, { gate: 'G-S2.07', verdict: 'PASS' }), qdrantUrl: q.url, apiKey: 'k', logFile: path.join(dir, 'l') }
  try {
    await assert.rejects(aliasSwap(opts, { deployCheck: failCheck }), /deploy-check/)
    const lock = path.join(dir, 'reindex.lock')
    fs.writeFileSync(lock, 'build running')
    await assert.rejects(aliasSwap({ ...opts, lockFile: lock }, { deployCheck: okCheck }), /lock/)
    assert.equal(q.aliases.get('bylaws_live'), OLD)
  } finally { await q.close() }
})

test('dry run prints the plan and changes nothing', async () => {
  const q = await fakeQdrant([OLD, NEW], { bylaws_live: OLD })
  const dir = tmp()
  try {
    const r = await aliasSwap({ alias: 'bylaws_live', to: NEW, gate: 'G-S2.07', verdict: verdict(dir, { gate: 'G-S2.07', verdict: 'PASS' }), qdrantUrl: q.url, apiKey: 'k', logFile: path.join(dir, 'l'), dryRun: true }, { deployCheck: okCheck, log: () => {} })
    assert.equal(r.action, 'dry-run')
    assert.equal(q.posts.length, 0)
    assert.equal(fs.existsSync(path.join(dir, 'l')), false)
  } finally { await q.close() }
})

test('swap: snapshots both, one atomic request, previous target recorded; back restores it', async () => {
  const q = await fakeQdrant([OLD, NEW], { bylaws_live: OLD })
  const dir = tmp()
  const logFile = path.join(dir, 'swaps.jsonl')
  try {
    const t0 = Date.now()
    const r = await aliasSwap({ alias: 'bylaws_live', to: NEW, gate: 'G-S2.07', verdict: verdict(dir, { gate: 'G-S2.07', verdict: 'PASS', candidate: NEW }), qdrantUrl: q.url, apiKey: 'k', logFile }, { deployCheck: okCheck, log: () => {} })
    assert.equal(r.action, 'swapped')
    assert.equal(r.from, OLD)
    assert.equal(q.aliases.get('bylaws_live'), NEW)
    const snaps = q.posts.filter((p) => p.path.endsWith('/snapshots')).map((p) => p.path)
    assert.deepEqual(snaps.sort(), [`/collections/${NEW}/snapshots`, `/collections/${OLD}/snapshots`].sort())
    const swaps = q.posts.filter((p) => p.path === '/collections/aliases')
    assert.equal(swaps.length, 1, 'one request')
    assert.deepEqual(swaps[0]!.body, { actions: [
      { delete_alias: { alias_name: 'bylaws_live' } },
      { create_alias: { collection_name: NEW, alias_name: 'bylaws_live' } },
    ] })
    const rec = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop()!)
    assert.equal(rec.from, OLD)
    assert.equal(rec.to, NEW)
    assert.equal(rec.gate, 'G-S2.07')
    assert.match(rec.verdictSha256, /^[0-9a-f]{64}$/)

    // rollback: never blocked by deploy-check or a verdict
    const b = await aliasSwap({ alias: 'bylaws_live', back: true, qdrantUrl: q.url, apiKey: 'k', logFile }, { deployCheck: failCheck, log: () => {} })
    assert.equal(b.action, 'back')
    assert.equal(q.aliases.get('bylaws_live'), OLD)
    assert.ok(Date.now() - t0 < 5000, 'swap and back under 5 s')
  } finally { await q.close() }
})

test('back with no recorded swap refuses', async () => {
  const q = await fakeQdrant([OLD], { bylaws_live: OLD })
  const dir = tmp()
  try {
    await assert.rejects(aliasSwap({ alias: 'bylaws_live', back: true, qdrantUrl: q.url, apiKey: 'k', logFile: path.join(dir, 'none.jsonl') }, { deployCheck: okCheck }), /no recorded swap/)
  } finally { await q.close() }
})

// Gap F9: provider health and the search-recall check.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { PROVIDERS, keysFor, providerHealth, summarise } from '../../lib/ops/provider-health'
import { RECALL_MIN_HITS, RECALL_PROBES, rankOf, recallSummary } from '../../lib/ops/recall-check'

type Reply = { status: number; body?: unknown }
function fakeFetch(route: (url: string, headers: Record<string, string>) => Reply) {
  const calls: string[] = []
  const fn = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push(url)
    const r = route(url, init?.headers ?? {})
    return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body ?? {} }
  }
  return { fn, calls }
}

test('keys come from the list variable, else the single-key variable', () => {
  const groq = PROVIDERS.find((p) => p.name === 'groq')!
  assert.deepEqual(keysFor(groq, { GROQ_API_KEYS: ' a , b ,' }), ['a', 'b'])
  assert.deepEqual(keysFor(groq, { GROQ_API_KEY: 'c' }), ['c'])
  assert.deepEqual(keysFor(groq, {}), [])
})

test('an invalid key and a removed model are reported per key, without key values', async () => {
  const { fn } = fakeFetch((url, h) => {
    if (url.includes('groq')) {
      if (h.authorization === 'Bearer bad') return { status: 401 }
      return { status: 200, body: { data: [{ id: 'openai/gpt-oss-120b' }] } }
    }
    return { status: 404 }
  })
  const env = { GROQ_API_KEYS: 'good,bad', GROQ_MODEL: 'llama-3.3-70b-versatile' }
  const h = await providerHealth(env, {}, fn)
  const groq = h.providers.find((p) => p.name === 'groq')!
  assert.equal(groq.usable, false)
  assert.deepEqual(groq.keys, [
    { key: 1, ok: false, detail: 'model llama-3.3-70b-versatile not offered' },
    { key: 2, ok: false, detail: 'HTTP 401' },
  ])
  assert.equal(h.ok, false)
  assert.ok(!JSON.stringify(h).includes('good'))
})

test('the brain alone is enough to answer; unconfigured providers are not warnings', async () => {
  const { fn, calls } = fakeFetch((url) =>
    url.endsWith('/brain/health') ? { status: 200, body: { ok: true, loaded: true, model: 'qwen3.8:27b' } } : { status: 500 },
  )
  const h = await providerHealth({ TRIJYA_NAS_BASE_URL: 'https://nas.example/' }, { 'CF-Access-Client-Id': 'x' }, fn)
  assert.equal(h.ok, true)
  assert.deepEqual(h.usable, ['brain'])
  assert.deepEqual(h.warnings, [])
  assert.deepEqual(calls, ['https://nas.example/brain/health'])
})

test('a brain that is not loaded, or a connector without /brain, is not usable', async () => {
  const notLoaded = fakeFetch(() => ({ status: 200, body: { ok: true, loaded: false } }))
  const a = await providerHealth({ TRIJYA_NAS_BASE_URL: 'https://n' }, {}, notLoaded.fn)
  assert.equal(a.ok, false)
  assert.match(a.warnings[0], /brain: not usable/)
  const noRoute = fakeFetch(() => ({ status: 404 }))
  const b = await providerHealth({ TRIJYA_NAS_BASE_URL: 'https://n' }, {}, noRoute.fn)
  assert.equal(b.providers[0].configured, false)
})

test('gemini model names drop the models/ prefix; one good key makes the provider usable', async () => {
  const { fn } = fakeFetch((url) =>
    url.includes('key=k2') ? { status: 200, body: { models: [{ name: 'models/gemini-2.5-flash' }] } } : { status: 429 },
  )
  const h = await providerHealth({ GEMINI_API_KEYS: 'k1,k2', GEMINI_MODEL: 'gemini-2.5-flash' }, {}, fn)
  assert.deepEqual(h.usable, ['gemini'])
  assert.deepEqual(h.warnings, ['gemini key 1: HTTP 429'])
})

test('summarise: ok only when some provider is usable', () => {
  assert.equal(summarise([]).ok, false)
  assert.equal(summarise([{ name: 'brain', configured: true, usable: true }]).ok, true)
})

test('recall: the source document is matched by file name at the end of the path', () => {
  const p = RECALL_PROBES[0]
  assert.equal(rankOf(p, ['/a/other.pdf', `/x/Y/${p.file.toUpperCase()}`]), 2)
  assert.equal(rankOf(p, ['/a/not-' + p.file]), null)
  assert.equal(rankOf(p, [p.file]), 1)
})

test('recall: one miss is tolerated, two fail', () => {
  const all = RECALL_PROBES.map((p) => ({ id: p.id, hit: true, rank: 1 }))
  assert.equal(recallSummary(all).ok, true)
  const oneMiss = all.map((r, i) => (i === 0 ? { ...r, hit: false, rank: null } : r))
  assert.equal(recallSummary(oneMiss).ok, true)
  assert.deepEqual(recallSummary(oneMiss).missed, [RECALL_PROBES[0].id])
  const twoMiss = oneMiss.map((r, i) => (i === 1 ? { ...r, hit: false, rank: null } : r))
  assert.equal(recallSummary(twoMiss).ok, false)
  assert.equal(RECALL_MIN_HITS, RECALL_PROBES.length - 1)
})

test('health checks: at most HEALTH_CALLS_PER_MINUTE a minute per check, then allowed again', async () => {
  const { HEALTH_CALLS_PER_MINUTE, takeHealthCall } = await import('../../lib/ops/health-limit')
  const t = 1_000_000
  for (let i = 0; i < HEALTH_CALLS_PER_MINUTE; i++) assert.equal(takeHealthCall('t-check', t + i), true)
  assert.equal(takeHealthCall('t-check', t + 10), false)
  assert.equal(takeHealthCall('other-check', t + 10), true)
  assert.equal(takeHealthCall('t-check', t + 61_000), true)
})

test('every health route checks the cron secret before anything else, then the limit', async () => {
  const { readFileSync } = await import('node:fs')
  for (const r of ['search', 'providers', 'recall']) {
    const src = readFileSync(`app/api/health/${r}/route.ts`, 'utf8')
    const auth = src.indexOf("if (!isCronAuthorized(request)) return errorResponse('Authentication required', 401)")
    const limit = src.indexOf(`healthLimitResponse('${r}')`)
    assert.ok(auth > 0 && limit > auth, r)
  }
})

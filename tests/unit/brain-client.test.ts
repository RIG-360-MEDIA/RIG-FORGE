// Plan ST4.02.01 / ST4.02.02: the app side of the brain host. Health and
// version payloads are read and checked field by field (log_bodies must be
// false), and the tokenizer endpoint gives exact counts, cached per prompt,
// with no silent fallback to a character estimate.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  brainBaseUrl,
  brainHealthReport,
  createTokenCounter,
  TokenizerUnavailableError,
  type BrainFetch,
} from '../../lib/llm/brain-client'

const HEALTH = { ok: true, loaded: true, sha: 'a1b2c3d', model_hash: 'sha256:aa', queue_length: 1, slots_busy: 1, slots_total: 2, gpu_memory_used_mb: 9800, gpu_memory_total_mb: 12288 }
const VERSION = { sha: 'a1b2c3d', runtime: 'llama.cpp', runtime_version: 'b11344', quantisation: 'IQ3_XXS', chat_template_hash: 'sha256:tt', model_file_hash: 'sha256:aa', log_bodies: false }

function fakeFetch(routes: Record<string, { status?: number; body?: unknown; throws?: Error }>, calls: string[] = []): BrainFetch {
  return async (url, init) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    const key = Object.keys(routes).find((k) => url.endsWith(k))
    const r = key ? routes[key]! : { status: 404, body: {} }
    if (r.throws) throw r.throws
    const status = r.status ?? 200
    return { status, ok: status >= 200 && status < 300, json: async () => r.body }
  }
}

test('base url: explicit BRAIN_V1_BASE_URL, else the connector /brain/v1, else none', () => {
  assert.equal(brainBaseUrl({ BRAIN_V1_BASE_URL: 'http://t7:8090/brain/v1/' }), 'http://t7:8090/brain/v1')
  assert.equal(brainBaseUrl({ TRIJYA_NAS_BASE_URL: 'https://nas.example/' }), 'https://nas.example/brain/v1')
  assert.equal(brainBaseUrl({}), null)
  assert.equal(brainBaseUrl({ TRIJYA_NAS_BASE_URL: 'https://nas.example', BRAIN_LLM_ENABLED: 'false' }), null)
})

test('health report: all fields present, log_bodies false -> ok', async () => {
  const r = await brainHealthReport('https://b/brain/v1', {}, fakeFetch({ '/health': { body: HEALTH }, '/version': { body: VERSION } }))
  assert.equal(r.ok, true)
  assert.equal(r.reachable, true)
  assert.deepEqual(r.missing, [])
  assert.equal(r.version?.log_bodies, false)
  assert.equal(r.health?.queue_length, 1)
})

test('health report: log_bodies true is not ok (gate runs must refuse it, T-SEC-16)', async () => {
  const r = await brainHealthReport('https://b/brain/v1', {}, fakeFetch({ '/health': { body: HEALTH }, '/version': { body: { ...VERSION, log_bodies: true } } }))
  assert.equal(r.ok, false)
  assert.match(r.problems.join(' '), /log_bodies is true/)
})

test('health report: missing fields are listed and make it not ok', async () => {
  const { sha: _sha, gpu_memory_used_mb: _g, ...partialHealth } = HEALTH
  const { chat_template_hash: _c, ...partialVersion } = VERSION
  const r = await brainHealthReport('https://b/brain/v1', {}, fakeFetch({ '/health': { body: partialHealth }, '/version': { body: partialVersion } }))
  assert.equal(r.ok, false)
  assert.deepEqual(r.missing.sort(), ['health.gpu_memory_used_mb', 'health.sha', 'version.chat_template_hash'])
})

test('health report: down or erroring brain is not reachable; headers are sent', async () => {
  const calls: string[] = []
  const down = await brainHealthReport('https://b/brain/v1', { 'CF-Access-Client-Id': 'id' }, fakeFetch({ '/health': { throws: new Error('ECONNREFUSED') }, '/version': { throws: new Error('ECONNREFUSED') } }, calls))
  assert.equal(down.reachable, false)
  assert.equal(down.ok, false)
  const err = await brainHealthReport('https://b/brain/v1', {}, fakeFetch({ '/health': { status: 502, body: {} }, '/version': { status: 502, body: {} } }))
  assert.match(err.problems.join(' '), /HTTP 502/)
  assert.equal(calls.length, 2)
})

test('tokenizer: exact count from the endpoint, cached per prompt', async () => {
  const calls: string[] = []
  const counter = createTokenCounter('https://b/brain/v1', {}, fakeFetch({ '/tokenize': { body: { count: 9906 } } }, calls))
  const messages = [{ role: 'system', content: 'Answer from passages.' }, { role: 'user', content: 'FAR?' }]
  assert.equal(await counter.count(messages), 9906)
  assert.equal(await counter.count(messages), 9906)
  assert.equal(calls.filter((c) => c.startsWith('POST')).length, 1, 'second call served from cache')
  await counter.count([...messages, { role: 'assistant', content: 'x' }])
  assert.equal(calls.length, 2, 'a different prompt is counted again')
})

test('tokenizer: endpoint down or bad payload -> TokenizerUnavailableError, never an estimate', async () => {
  const messages = [{ role: 'user', content: 'FAR?' }]
  const down = createTokenCounter('https://b/brain/v1', {}, fakeFetch({ '/tokenize': { throws: new Error('ECONNREFUSED') } }))
  await assert.rejects(down.count(messages), TokenizerUnavailableError)
  const bad = createTokenCounter('https://b/brain/v1', {}, fakeFetch({ '/tokenize': { body: { count: -3 } } }))
  await assert.rejects(bad.count(messages), TokenizerUnavailableError)
  const http = createTokenCounter('https://b/brain/v1', {}, fakeFetch({ '/tokenize': { status: 500, body: {} } }))
  await assert.rejects(http.count(messages), TokenizerUnavailableError)
  const none = createTokenCounter(null, {}, fakeFetch({}))
  await assert.rejects(none.count(messages), TokenizerUnavailableError)
})

test('tokenizer: a failure is not cached', async () => {
  let fail = true
  const fetchFn: BrainFetch = async () => {
    if (fail) throw new Error('down')
    return { status: 200, ok: true, json: async () => ({ count: 12 }) }
  }
  const counter = createTokenCounter('https://b/brain/v1', {}, fetchFn)
  const m = [{ role: 'user', content: 'hi' }]
  await assert.rejects(counter.count(m))
  fail = false
  assert.equal(await counter.count(m), 12)
})

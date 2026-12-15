// Plan ST0.08.02: the Postgres trace sink. Every required event for a fixture
// request; no auth/secret fields and no question, answer or passage text in
// any payload; a dead database never fails the answer and every lost row is
// counted; the sink adds < 20 ms p95 per request; off without RAG_TRACE=1.
import './helpers/rag-fixture'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { fixtureFetch, POINTS, QUERIES } from './helpers/rag-fixture'
import { REQUIRED_EVENTS, TRACE_EVENTS } from '../../lib/rag/trace-schema'
import { isTraceEnabled, resetTraceSinkHealth, startRequestTrace, traceSinkHealth, type TraceRow, type TraceStore } from '../../lib/rag/trace-sink-pg'
import { setTraceSink, trace, traceEnabled } from '../../lib/rag/trace'

const realFetch = globalThis.fetch
before(() => { globalThis.fetch = fixtureFetch })
after(() => { globalThis.fetch = realFetch; setTraceSink(null) })

const QUESTION = QUERIES[0]![1]

function memoryStore(): TraceStore & { rows: TraceRow[] } {
  const rows: TraceRow[] = []
  return { rows, async insert(_id, r) { rows.push(...r) } }
}

const settle = () => new Promise((r) => setTimeout(r, 20))

/** One request the way the Bylaws route runs it; the answer stages are the hooks streamFromPassages fires. */
async function fixtureRequest(store: TraceStore, opts: { runId?: string | null } = {}) {
  const { retrieve } = await import('../../lib/rag/answer')
  const rt = startRequestTrace({ enabled: true, store, runId: opts.runId ?? null })
  rt.event('route', { route: 'bylaws_tab', source: 'bylaws', class: null })
  rt.event('shelf', { served: false, entryId: null, bypassed: !!opts.runId })
  const r = await rt.run(() => retrieve('bylaws', QUESTION, 8, { area: 'all-states' }))
  await rt.run(async () => {
    trace('answer.context', () => ({ passages: r.passages.length, passageIds: r.passages.map((p) => `${p.path}#${p.chunkIndex}`), shown: r.passages.length, promptChars: 4000, allMatched: r.allMatched }))
    trace('answer.draft', () => ({ text: `Draft that quotes ${r.passages[0]?.text}`, meta: { provider: 'groq', model: 'm' } }))
    trace('answer.final', () => ({ removed: ['9.9'], verifiedCount: 2 }))
    trace('answer.path', { path: 'checked-shown' })
  })
  rt.event('generation', { provider: 'groq', model: 'm', ms: 1200, retries: null })
  rt.event('answer', { disposition: 'answered', cited: 2 })
  rt.finish('ql-1', 'rig360')
  return r
}

test('off unless RAG_TRACE=1: no sink, nothing collected', () => {
  assert.equal(isTraceEnabled({}), false)
  assert.equal(isTraceEnabled({ RAG_TRACE: '0' }), false)
  assert.equal(isTraceEnabled({ RAG_TRACE: '1' }), true)
  setTraceSink(null)
  const rt = startRequestTrace({ enabled: false })
  rt.event('answer', { disposition: 'answered', cited: 1 })
  rt.finish('x', 'rig360')
  assert.equal(traceEnabled(), false)
})

test('every required event is present for a fixture request, each valid against its schema', async () => {
  const store = memoryStore()
  await fixtureRequest(store)
  await settle()
  const stages = new Set(store.rows.map((r) => r.stage))
  for (const e of REQUIRED_EVENTS) assert.ok(stages.has(e), `event ${e} present (got ${[...stages].join(', ')})`)
  for (const row of store.rows) {
    assert.ok(TRACE_EVENTS[row.stage].safeParse(row.payload).success, `${row.stage} payload valid`)
    assert.equal(row.queryLogId, 'ql-1')
    assert.ok(row.ms >= 0)
  }
  const search = store.rows.find((r) => r.stage === 'search')!.payload as { candidates: Array<[string, number]> }
  assert.ok(search.candidates.length > 0 && search.candidates[0]![0].includes('#'), 'candidates are [pointId, score]')
})

test('no auth or secret field names and no question, draft or passage text in any payload', async () => {
  const store = memoryStore()
  await fixtureRequest(store, { runId: 'run-1' })
  await settle()
  const json = JSON.stringify(store.rows.map((r) => r.payload))
  assert.doesNotMatch(json, /"[^"]*(authorization|cookie|key|token|secret|password)[^"]*":/i)
  assert.ok(!json.includes(QUESTION), 'question text absent')
  assert.ok(!json.includes('Draft that quotes'), 'draft text absent')
  for (const p of POINTS) assert.ok(!json.includes(String(p.payload.text).slice(0, 40)), 'passage text absent')
  assert.ok(store.rows.every((r) => r.runId === 'run-1'))
  const shelf = store.rows.find((r) => r.stage === 'shelf')!.payload
  assert.deepEqual(shelf, { served: false, entryId: null, bypassed: true })
})

test('database down: the request completes, every event is counted as dropped', async () => {
  resetTraceSinkHealth()
  const down: TraceStore = { insert: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:5432') } }
  const counted = memoryStore()
  const r = await fixtureRequest(down)
  assert.ok(r.passages.length > 0, 'answer path unaffected')
  await settle()
  await fixtureRequest(counted)
  await settle()
  const h = traceSinkHealth()
  assert.equal(h.dropped, counted.rows.length, 'dropped = the events of the failed request')
  assert.equal(h.failures, 1)
  assert.equal(h.pending, 0)
})

test('a request with no query-log id drops (and counts) its events instead of writing orphans', async () => {
  resetTraceSinkHealth()
  const store = memoryStore()
  const rt = startRequestTrace({ enabled: true, store })
  rt.event('answer', { disposition: 'unavailable', cited: null })
  rt.finish(null, 'rig360')
  await settle()
  assert.equal(store.rows.length, 0)
  assert.equal(traceSinkHealth().dropped, 1)
})

test('overhead: the sink adds < 20 ms p95 per fixture request', async () => {
  const { retrieve } = await import('../../lib/rag/answer')
  const store = memoryStore()
  const p95 = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.95)]!
  const plain: number[] = [], traced: number[] = []
  for (let i = 0; i < 30; i++) {
    setTraceSink(null)
    let t = performance.now()
    await retrieve('bylaws', QUESTION, 8, { area: 'all-states' })
    plain.push(performance.now() - t)
    t = performance.now()
    const rt = startRequestTrace({ enabled: true, store })
    await rt.run(() => retrieve('bylaws', QUESTION, 8, { area: 'all-states' }))
    rt.finish('ql-x', 'rig360')
    traced.push(performance.now() - t)
  }
  const extra = p95(traced) - p95(plain)
  assert.ok(extra < 20, `p95 overhead ${extra.toFixed(2)} ms`)
  setTraceSink(null)
})

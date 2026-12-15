// Plan S0.02 PR-D (ST0.02.02): the trace hooks change nothing. With no sink
// installed, retrieve() returns byte for byte what it returned before the
// hooks existed (the golden file was written by this test on main BEFORE the
// hooks were added); with a sink installed the output is still identical and
// the hooks report the stages they saw.
//
// Qdrant and the embedder are a fake behind globalThis.fetch: no network.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const DIM = 384
const BYLAWS = 'test_bylaws'
const NAS = 'test_nas'
Object.assign(process.env, {
  QDRANT_URL: 'http://qdrant.fixture.test:6333',
  QDRANT_API_KEY: 'fixture-read-key',
  QDRANT_COLLECTION: NAS,
  QDRANT_BYLAWS_COLLECTION: BYLAWS,
  HF_API_KEY: 'fixture-hf-key',
  HF_EMBEDDING_MODEL: 'BAAI/bge-small-en-v1.5',
  HF_EMBEDDING_DIM: String(DIM),
  RAG_EMBED_VIA_CONNECTOR: 'false',
  RAG_MIN_SCORE: '0.5',
})
delete process.env.RAG_HYBRID
delete process.env.RAG_CORE_URL
delete process.env.TRIJYA_NAS_BASE_URL
// Never a real database: the index-version check fails fast and is skipped.
process.env.DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:1/none'

const here = dirname(fileURLToPath(import.meta.url))
const GOLDEN = join(here, 'fixtures', 'trace-noop', 'retrieve-golden.json')
/** The golden as written (a Windows checkout may have turned its line ends into CRLF). */
const golden = () => readFileSync(GOLDEN, 'utf8').replace(/\r\n/g, '\n')

interface Point { id: string; score: number; payload: Record<string, unknown> }
/** The same deterministic id as lib/rag/qdrant.ts pointId(), so neighbour reads find the passages. */
function pointId(path: string, chunkIndex: number): string {
  const h = createHash('sha256').update(`rig360:WD:${path}:${chunkIndex}`).digest('hex')
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-')
}
const doc = (_n: number, path: string, chunkIndex: number, text: string, score: number): Point => ({
  id: pointId(path, chunkIndex), score,
  payload: { organizationId: 'rig360', server: 'WD', path, fileName: path.split('/').pop()!, chunkIndex, text },
})
const POINTS: Point[] = [
  doc(1, '/Bylaws/Uttarakhand/MDDA Building Bye-laws 2016.pdf', 0, 'Mussoorie Dehradun Development Authority Building Bye-laws 2016', 0.71),
  doc(2, '/Bylaws/Uttarakhand/MDDA Building Bye-laws 2016.pdf', 12, 'Table 3: Residential plotted. Plot area (sq m) | Ground coverage | FAR\n101-200 | 65% | 1.80\n201-300 | 60% | 1.75', 0.82),
  doc(3, '/Bylaws/Uttarakhand/MDDA Building Bye-laws 2016.pdf', 13, 'Setbacks for residential plots: front 3.0 m, rear 1.5 m for plots up to 200 sq m.', 0.77),
  doc(4, '/Bylaws/Central/NBC 2016 Part 4 Fire.pdf', 40, 'Fire exits: every floor shall have at least two exits remote from each other.', 0.74),
  doc(5, '/Bylaws/Central/Model Building Bye-laws 2016.pdf', 7, 'Model table: residential FAR 2.0 for plots above 200 sq m.', 0.69),
  doc(6, '/Bylaws/Uttar Pradesh/UP Building Bye-laws 2008.pdf', 22, 'FAR for residential plotted development 1.5 up to 150 sq m.', 0.66),
  doc(7, '/Bylaws/Uttarakhand/MDDA Building Bye-laws 2016.pdf', 30, 'Parking: one car space for every 100 sq m of built up area.', 0.58),
  doc(8, '/Bylaws/Central/NBC 2016 Part 4 Fire.pdf', 41, 'Fire escape staircases shall be at least 1.0 m wide.', 0.52),
]

function pathFilter(body: Record<string, unknown>): Set<string> | null {
  const must = ((body.filter as { must?: Array<{ key: string; match: { any?: string[] } }> } | undefined)?.must) ?? []
  const p = must.find((m) => m.key === 'path' && m.match.any)
  return p ? new Set(p.match.any) : null
}

function fakeQdrant(path: string, body: Record<string, unknown>): unknown {
  if (/\/collections\/[^/]+\/exists$/.test(path)) return { exists: true }
  if (/\/collections\/[^/]+\/index$/.test(path)) return { operation_id: 1, status: 'completed' }
  if (/\/collections\/[^/]+$/.test(path)) return { status: 'green', config: { params: { vectors: { size: DIM, distance: 'Cosine' } } } }
  if (/\/points$/.test(path)) {
    const ids = new Set(body.ids as string[])
    return POINTS.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, payload: p.payload }))
  }
  if (/\/points\/scroll$/.test(path)) {
    const only = pathFilter(body)
    return { points: POINTS.filter((p) => !only || only.has(p.payload.path as string)).map((p) => ({ id: p.id, payload: p.payload })), next_page_offset: null }
  }
  if (/\/points\/search$/.test(path)) {
    const only = pathFilter(body)
    const floor = Number(body.score_threshold ?? 0)
    // A per-query nudge keeps the order stable but query dependent.
    const v = body.vector as number[]
    const nudge = (id: string) => ((v[parseInt(id.slice(0, 4), 16) % DIM]! * 1000) % 7) / 1000
    return POINTS
      .filter((p) => !only || only.has(p.payload.path as string))
      .map((p) => ({ id: p.id, version: 1, score: Math.round((p.score + nudge(p.id)) * 1e6) / 1e6, payload: p.payload }))
      .filter((p) => p.score >= floor)
      .sort((a, b) => b.score - a.score)
      .slice(0, Number(body.limit ?? 10))
  }
  return {}
}

/** Deterministic "embedding" of a text. */
function embed(text: string): number[] {
  const out = new Array(DIM).fill(0)
  for (let i = 0; i < text.length; i++) out[i % DIM] += text.charCodeAt(i) / 1000
  return out
}

const realFetch = globalThis.fetch
before(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined)
    const body = raw ? JSON.parse(String(raw)) as Record<string, unknown> : {}
    if (url.host.includes('huggingface')) {
      return new Response(JSON.stringify((body.inputs as string[]).map(embed)), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url.host === 'qdrant.fixture.test:6333') {
      return new Response(JSON.stringify({ result: fakeQdrant(url.pathname, body), status: 'ok', time: 0 }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    throw new Error(`unexpected fetch in fixture: ${url.href}`)
  }) as typeof fetch
})
after(() => { globalThis.fetch = realFetch })

const QUERIES: Array<[source: 'bylaws' | 'nas', query: string, opts: Record<string, string>]> = [
  ['bylaws', 'FAR and ground coverage for a 150 sq m residential plot', {}],
  ['bylaws', 'setbacks for a 180 sq m residential plot in Uttarakhand', { state: 'Uttarakhand' }],
  ['bylaws', 'how many fire exits does a floor need', { area: 'central' }],
  ['nas', 'parking spaces per built up area', {}],
]

async function runAll(): Promise<string> {
  const { retrieve } = await import('../../lib/rag/answer')
  const out: unknown[] = []
  for (const [source, query, opts] of QUERIES) out.push(await retrieve(source, query, 8, opts))
  return JSON.stringify(out, null, 1)
}

test('with no sink, retrieve() output is byte-identical to the pre-hook golden', async () => {
  const got = await runAll()
  if (process.env.UPDATE_TRACE_GOLDEN === '1') {
    mkdirSync(dirname(GOLDEN), { recursive: true })
    writeFileSync(GOLDEN, got)
  }
  assert.equal(got, golden())
})

test('with a sink installed, output is unchanged and the hooks report stages', async () => {
  const trace = await import('../../lib/rag/trace').catch(() => null)
  assert.ok(trace, 'lib/rag/trace.ts exists')
  const seen: string[] = []
  trace.setTraceSink((stage) => { seen.push(stage) })
  try {
    assert.equal(await runAll(), golden())
  } finally {
    trace.setTraceSink(null)
  }
  for (const stage of ['retrieve.scope', 'retrieve.found', 'retrieve.inScope', 'search.page', 'constrained.constraints', 'constrained.pool']) {
    assert.ok(seen.includes(stage), `stage ${stage} traced (saw: ${[...new Set(seen)].join(', ')})`)
  }
})

test('a throwing sink never breaks retrieve()', async () => {
  const trace = await import('../../lib/rag/trace').catch(() => null)
  assert.ok(trace, 'lib/rag/trace.ts exists')
  trace.setTraceSink(() => { throw new Error('sink down') })
  try {
    assert.equal(await runAll(), golden())
  } finally {
    trace.setTraceSink(null)
  }
})

test('lazy payloads are not built when no sink is installed', async () => {
  const trace = await import('../../lib/rag/trace').catch(() => null)
  assert.ok(trace, 'lib/rag/trace.ts exists')
  let built = 0
  trace.trace('x', () => { built++; return {} })
  assert.equal(built, 0)
  assert.equal(trace.traceEnabled(), false)
})

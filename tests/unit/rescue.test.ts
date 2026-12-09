// RC3 (9 Dec 2026): passages the query patterns drop are kept when the reranker finds them relevant.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rerankFirst, rerankRescue, selectRescued } from '../../lib/rag/rescue'

const P = (id: string, text = id) => ({ id, text })

test('selectRescued keeps scores at or above the bar, best first, never unscored ones', () => {
  const out = selectRescued([P('a'), P('b'), P('c'), P('d')], [0.4, 0.92, null, 0.5], 0.5)
  assert.deepEqual(out.map((x) => x.id), ['b', 'd'])
  assert.equal(out[0]!.rerankScore, 0.92)
  assert.deepEqual(selectRescued([P('a')], [Number.NaN], 0.5), [])
})

test('rerankRescue skips passages already taken and reads only the pool top', async () => {
  let seen: string[] = []
  const core = { rerank: async (_q: string, ps: string[]) => { seen = ps; return ps.map((p) => (p === 'clause' ? 0.97 : 0.01)) } }
  const out = await rerankRescue('how far from an aerodrome', [P('row'), P('clause'), P('noise')], (h) => h.id, new Set(['row']), core)
  assert.deepEqual(seen, ['clause', 'noise'])
  assert.deepEqual(out.map((x) => x.id), ['clause'])
})

test('rerankRescue rescues nothing when the reranker fails or is switched off', async () => {
  const down = { rerank: async () => { throw new Error('rag-core unavailable') } }
  assert.deepEqual(await rerankRescue('q', [P('a')], (h) => h.id, new Set(), down), [])
  process.env.RAG_RESCUE = '0'
  try {
    const up = { rerank: async (_q: string, ps: string[]) => ps.map(() => 0.99) }
    assert.deepEqual(await rerankRescue('q', [P('a')], (h) => h.id, new Set(), up), [])
  } finally {
    delete process.env.RAG_RESCUE
    _resetRescuePause()
  }
})

test('rerankFirst puts the relevant passages first, then the old order of the rest', async () => {
  const core = { rerank: async (_q: string, ps: string[]) => ps.map((p) => (p === 'clause' ? 0.9 : p === 'table' ? 0.6 : 0.05)) }
  const out = await rerankFirst('q', [P('noise'), P('table'), P('other'), P('clause')], (h) => h.id, (rest) => rest, core)
  assert.deepEqual(out.map((x) => x.id), ['clause', 'table', 'noise', 'other'])
  const down = { rerank: async () => { throw new Error('down') } }
  _resetRescuePause()
  assert.deepEqual((await rerankFirst('q', [P('b'), P('a')], (h) => h.id, (rest) => [...rest].reverse(), down)).map((x) => x.id), ['a', 'b'])
})

// Red team 9 Dec (MAJOR 1, MINOR latency): exclusions, one deadline per question, score reuse, pause.
import { newRescueContext, rescuePool, _resetRescuePause } from '../../lib/rag/rescue'

const D = (id: string, fileName: string) => ({ id, text: id, fileName })

test('rescuePool leaves out every pattern-matched key and, when the state answers, model documents', () => {
  const pool = [D('row', 'MDDA.pdf'), D('other-use', 'MDDA.pdf'), D('bis', 'Final Standardized Development and Building Regulations.pdf'), D('clause', 'MDDA.pdf')]
  const keep = rescuePool(pool, (h) => h.id, { matched: new Set(['row', 'other-use']), hideModels: true })
  assert.deepEqual(keep.map((h) => h.id), ['clause'])
  const all = rescuePool(pool, (h) => h.id, { matched: new Set(['row']), hideModels: false })
  assert.deepEqual(all.map((h) => h.id), ['other-use', 'bis', 'clause'])
})

test('rerankRescue reuses scores already known for the question and reranks only the rest', async () => {
  _resetRescuePause()
  const ctx = newRescueContext()
  ctx.scores.set('known', 0.95)
  let sent: string[] = []
  const core = { rerank: async (_q: string, ps: string[]) => { sent = ps; return ps.map(() => 0.1) } }
  const out = await rerankRescue('q', [P('known'), P('new')], (h) => h.id, new Set(), core, ctx)
  assert.deepEqual(sent, ['new'])
  assert.deepEqual(out.map((x) => x.id), ['known'])
  assert.equal(ctx.scores.get('new'), 0.1)
  // A second pass of the same question (an older-edition search) reranks nothing again.
  sent = []
  await rerankRescue('q', [P('new'), P('known')], (h) => h.id, new Set(), core, ctx)
  assert.deepEqual(sent, [])
})

test('rerankRescue starts no rerank after the question deadline, and passes the time left as the timeout', async () => {
  _resetRescuePause()
  let calls = 0
  let timeout: number | undefined
  const core = { rerank: async (_q: string, ps: string[], t?: number) => { calls++; timeout = t; return ps.map(() => 0.9) } }
  const late = { deadline: Date.now() - 1, scores: new Map<string, number | null>() }
  assert.deepEqual(await rerankRescue('q', [P('a')], (h) => h.id, new Set(), core, late), [])
  assert.equal(calls, 0)
  const ctx = { deadline: Date.now() + 3000, scores: new Map<string, number | null>() }
  await rerankRescue('q', [P('a')], (h) => h.id, new Set(), core, ctx)
  assert.equal(calls, 1)
  assert.ok(timeout! <= 3000 && timeout! > 2000)
})

test('after a reranker failure, rescue pauses instead of waiting again on every search', async () => {
  _resetRescuePause()
  let calls = 0
  const down = { rerank: async () => { calls++; throw new Error('timeout') } }
  assert.deepEqual(await rerankRescue('q', [P('a')], (h) => h.id, new Set(), down, newRescueContext()), [])
  assert.deepEqual(await rerankRescue('q2', [P('b')], (h) => h.id, new Set(), down, newRescueContext()), [])
  assert.equal(calls, 1)
  _resetRescuePause()
})

test('a rescue-only result is never a full match: older editions are still searched and the prompt says "closest"', async () => {
  const { rescuedOnly } = await import('../../lib/rag/rescue')
  const hit = { server: 's', path: '/a.pdf', fileName: 'a.pdf', chunkIndex: 1, text: 't', score: 0.8, rerankScore: 0.9 }
  const r = rescuedOnly([hit, { ...hit, chunkIndex: 2 }] as never, { topics: ['far'] } as never, 1)
  assert.equal(r.allMatched, false)
  assert.equal(r.rescued, true)
  assert.equal(r.hits.length, 1)
  assert.equal(r.hits[0]!.rescued, true)
  assert.ok(!('rerankScore' in r.hits[0]!))
})

// Independent review 9 Dec (MAJOR 5, MINOR 9).
test('rerankFirst puts the state\'s own and in-force passages ahead among the relevant ones', async () => {
  _resetRescuePause()
  const core = { rerank: async (_q: string, ps: string[]) => ps.map((p) => (p === 'nbc' ? 0.95 : p === 'state' ? 0.6 : 0.01)) }
  const out = await rerankFirst('q', [P('nbc'), P('noise'), P('state')], (h) => h.id, (rest) => rest, core, newRescueContext(), (h) => (h.id === 'state' ? 1 : 0))
  assert.deepEqual(out.map((x) => x.id), ['state', 'nbc', 'noise'])
})

test('a rerank timeout caused only by the question\'s short budget, or a 4xx, does not pause rescue', async () => {
  _resetRescuePause()
  let calls = 0
  const slow = { rerank: async () => { calls++; throw new Error('/v1/rerank: The operation was aborted due to timeout') } }
  await rerankRescue('q', [P('a')], (h) => h.id, new Set(), slow, { deadline: Date.now() + 1000, scores: new Map() })
  const bad = { rerank: async () => { calls++; throw new Error('/v1/rerank: HTTP 422 bad input') } }
  await rerankRescue('q', [P('b')], (h) => h.id, new Set(), bad, newRescueContext())
  const ok = { rerank: async (_q: string, ps: string[]) => { calls++; return ps.map(() => 0.9) } }
  assert.equal((await rerankRescue('q', [P('c')], (h) => h.id, new Set(), ok, newRescueContext())).length, 1)
  assert.equal(calls, 3)
})

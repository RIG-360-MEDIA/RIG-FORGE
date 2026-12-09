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
  }
})

test('rerankFirst puts the relevant passages first, then the old order of the rest', async () => {
  const core = { rerank: async (_q: string, ps: string[]) => ps.map((p) => (p === 'clause' ? 0.9 : p === 'table' ? 0.6 : 0.05)) }
  const out = await rerankFirst('q', [P('noise'), P('table'), P('other'), P('clause')], (h) => h.id, (rest) => rest, core)
  assert.deepEqual(out.map((x) => x.id), ['clause', 'table', 'noise', 'other'])
  const down = { rerank: async () => { throw new Error('down') } }
  assert.deepEqual((await rerankFirst('q', [P('b'), P('a')], (h) => h.id, (rest) => [...rest].reverse(), down)).map((x) => x.id), ['a', 'b'])
})

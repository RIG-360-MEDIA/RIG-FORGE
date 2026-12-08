// Gaps C1, C2, C4: query variants, RRF fusion, rerank, fail-soft (lib/rag/hybrid.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildVariants, glossaryExpansion, httpRagCore, hybridSearch, looksRomanisedHindi, rerankQuery, resetRagCorePause, rrfFuse, RagCoreUnavailableError,
  type Candidate, type HybridDeps, type RagCore,
} from '../../lib/rag/hybrid'

test('RRF: a passage found by several lists beats one ranked first by only one', () => {
  const fused = rrfFuse([['a', 'b', 'c'], ['b', 'd'], ['b', 'a']], 60)
  assert.equal(fused[0]!.id, 'b')
  assert.equal(fused[0]!.lists, 3)
  assert.equal(fused[1]!.id, 'a')
  // 1/(60+1) + 1/(60+2) + 1/(60+1)
  assert.ok(Math.abs(fused[0]!.score - (1 / 61 + 1 / 62 + 1 / 61)) < 1e-12)
})

test('RRF: duplicates within one list count once; ties keep first-seen order', () => {
  const fused = rrfFuse([['x', 'x', 'y'], ['z']], 60)
  assert.equal(fused.find((f) => f.id === 'x')!.lists, 1)
  assert.deepEqual(fused.map((f) => f.id), ['x', 'z', 'y'])
})

test('glossary: FAR in English expands to the Hindi forms, whole words only', () => {
  const g = glossaryExpansion('What is the maximum FAR for a plot?')
  assert.ok(g.concepts.includes('far'))
  assert.ok(g.extra.includes('तल क्षेत्र अनुपात'))
  assert.ok(g.extra.includes('एफ.ए.आर.'))
  assert.equal(glossaryExpansion('farm house rules').concepts.includes('far'), false)
})

test('glossary: Hindi सेटबैक and भू-आच्छादन expand to English', () => {
  assert.ok(glossaryExpansion('न्यूनतम सेटबैक').extra.includes('setback'))
  assert.ok(glossaryExpansion('अधिकतम भू-आच्छादन').extra.includes('ground coverage'))
})

test('romanised Hindi detection', () => {
  assert.equal(looksRomanisedHindi('dehradun mein 200 varg meter aawasiya bhukhand ka adhiktam far kitna hai'), true)
  assert.equal(looksRomanisedHindi('What is the maximum FAR for a residential plot?'), false)
  assert.equal(looksRomanisedHindi('देहरादून में FAR कितना है'), false)
})

const fakeCore = (over: Partial<RagCore> = {}): RagCore => ({
  sparse: async (texts) => texts.map((_, i) => ({ indices: [i + 1], values: [1] })),
  xlit: async () => ['देहरादून में आवासीय भूखंड का एफएआर कितना है'],
  rerank: async (_q, passages) => passages.map((p) => (p.includes('BEST') ? 0.99 : 0.1)),
  ...over,
})

test('variants: original first, Devanagari for romanised Hindi, glossary, deduplicated', async () => {
  const v = await buildVariants('dehradun mein aawasiya bhukhand ka far kitna hai', fakeCore())
  assert.equal(v[0]!.kind, 'original')
  assert.ok(v.some((x) => x.kind === 'xlit' && x.text.includes('देहरादून')))
  assert.ok(v.some((x) => x.kind === 'glossary'))
  assert.equal(new Set(v.map((x) => x.text)).size, v.length)
})

test('variants: xlit failure leaves the other variants', async () => {
  const v = await buildVariants('dehradun mein far kitna hai', fakeCore({ xlit: async () => { throw new Error('down') } }))
  assert.equal(v[0]!.kind, 'original')
  assert.equal(v.some((x) => x.kind === 'xlit'), false)
})

function fakeDeps(core: RagCore, lists: Candidate[][] = []): HybridDeps & { calls: number } {
  const deps = {
    calls: 0,
    core,
    embed: async (texts: string[]) => texts.map(() => [0.1, 0.2]),
    async search(requests: unknown[]) {
      deps.calls++
      return lists.length ? lists : requests.map((_, i) => [
        { id: `p${i}`, text: `passage ${i}`, payload: { path: `f${i}` }, dense: 0.8 },
        { id: 'shared', text: 'BEST passage', payload: { path: 'shared' }, dense: 0.83 },
      ])
    },
    denseScores: async (_v: number[], ids: string[]) => new Map(ids.map((id) => [id, 0.7])),
  }
  return deps
}

test('hybridSearch: fuses lists, reranks, returns limit with cosine scores', async () => {
  const r = await hybridSearch('What is the maximum FAR for a plot?', 3, fakeDeps(fakeCore()))
  assert.equal(r.hits.length, 3)
  assert.equal(r.hits[0]!.id, 'shared')
  assert.equal(r.hits[0]!.rerankScore, 0.99)
  assert.equal(r.reranked, true)
  for (const h of r.hits) assert.ok(h.score > 0)
})

test('hybridSearch: reranker down -> fused order, search still answers', async () => {
  const r = await hybridSearch('What is the maximum FAR for a plot?', 2, fakeDeps(fakeCore({ rerank: async () => { throw new RagCoreUnavailableError('x') } })))
  assert.equal(r.reranked, false)
  assert.equal(r.hits[0]!.id, 'shared') // in every list, so first by RRF
})

test('hybridSearch: rag-core sparse down -> RagCoreUnavailableError (caller falls back to dense)', async () => {
  const deps = fakeDeps(fakeCore({ sparse: async () => { throw new RagCoreUnavailableError('down') } }))
  await assert.rejects(() => hybridSearch('FAR for a plot', 8, deps), RagCoreUnavailableError)
  assert.equal(deps.calls, 0)
})

test('hybridSearch: passages without a dense score of the original get one fetched', async () => {
  const lists: Candidate[][] = [
    [{ id: 'a', text: 'a', payload: {}, dense: 0.9 }],
    [{ id: 'sparse-only', text: 'BEST', payload: {} }],
  ]
  const r = await hybridSearch('plot', 2, fakeDeps(fakeCore(), lists))
  const s = r.hits.find((h) => h.id === 'sparse-only')!
  assert.equal(s.score, 0.7)
})

test('variants: English, Hindi and Hinglish versions share both restatements', async () => {
  const qs = [
    'What is the maximum FAR for a residential plot of 200 square metres?',
    'देहरादून में 200 वर्ग मीटर के आवासीय भूखंड के लिए अधिकतम एफएआर कितना है?',
    'Dehradun me 200 sq m residential plot ka max FAR kitna hai?',
  ]
  const sets = await Promise.all(qs.map(async (q) => (await buildVariants(q, fakeCore({ xlit: async () => [] }))).filter((v) => v.kind === 'restatement').map((v) => v.text)))
  assert.equal(sets[0]!.length, 2)
  assert.deepEqual(sets[1], sets[0])
  assert.deepEqual(sets[2], sets[0])
})

test('variants: a romanised question is parsed from its Devanagari candidate', async () => {
  const v = await buildVariants('dehradun mein 200 varg meter aawasiya bhukhand ka adhiktam far kitna hai',
    fakeCore({ xlit: async () => ['देहरादून में 200 वर्ग मीटर आवासीय भूखंड का अधिकतम एफएआर कितना है'] }))
  assert.ok(v.some((x) => x.kind === 'restatement' && x.text.includes('residential')))
})

test('rerank query: original plus restatements, else the first Devanagari candidate', () => {
  assert.equal(rerankQuery('q', [{ kind: 'original', text: 'q' }, { kind: 'restatement', text: 'A' }, { kind: 'restatement', text: 'B' }]), 'q | A | B')
  assert.equal(rerankQuery('q', [{ kind: 'original', text: 'q' }, { kind: 'xlit', text: 'क' }]), 'q | क')
  assert.equal(rerankQuery('q', [{ kind: 'original', text: 'q' }]), 'q')
})

test('rag-core client: a missing route (404) pauses calls; a reranker failure does not', async () => {
  const realFetch = globalThis.fetch
  process.env.RAG_CORE_URL = 'http://rag-core.test'
  let calls = 0
  try {
    resetRagCorePause()
    globalThis.fetch = (async () => { calls++; return new Response('{"detail":"Not Found"}', { status: 404 }) }) as typeof fetch
    await assert.rejects(() => httpRagCore.sparse(['x']), RagCoreUnavailableError)
    await assert.rejects(() => httpRagCore.sparse(['x']), /paused/)
    assert.equal(calls, 1)
    resetRagCorePause()
    calls = 0
    globalThis.fetch = (async () => { calls++; return new Response('boom', { status: 503 }) }) as typeof fetch
    await assert.rejects(() => httpRagCore.rerank('q', ['p']), RagCoreUnavailableError)
    globalThis.fetch = (async () => { calls++; return new Response('{"scores":[{"score":0.5}]}', { status: 200 }) }) as typeof fetch
    assert.deepEqual(await httpRagCore.rerank('q', ['p']), [0.5])
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.RAG_CORE_URL
    resetRagCorePause()
  }
})

// Step 6: answers with page citations and a clean not_found (flag RAG_CITATIONS=1). Stubs only; no model, no index.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { citationsOn } from '../../lib/rag/citations/flag'
import { loadPageMap, pageLabel, pageMapFromJson, resolvePage } from '../../lib/rag/citations/page-map'
import { buildCitations, editionOf } from '../../lib/rag/citations/build'
import { NOT_FOUND_MARKER, notFoundText } from '../../lib/rag/citations/not-found'
import { finalizeCitedAnswer, citedPayload, type CitationRetrieval } from '../../lib/rag/citations/finalize'

const P = (over: Record<string, unknown>) => ({
  server: 'WD', path: '/by_laws/up/ub.pdf', fileName: 'ub.pdf', chunkIndex: 1, score: 0.9, text: 'x', ...over,
}) as never

const retrieval = (passages: unknown[], extra: Record<string, unknown> = {}): CitationRetrieval => ({
  query: 'FAR for a 2000 sq m plot in Uttar Pradesh', passages: passages as never, state: 'Uttar Pradesh', ...extra,
})

const far = P({ chunkIndex: 5, fileName: 'UP Byelaws 2025.pdf', path: '/utility data/By_Laws/UTTAR PRADESH/up2025.pdf', year: 2025, docDate: '2025-07-03', docStatus: 'notified', text: 'Residential plotted development. The permissible FAR for plots above 1000 sq m is 1.75 and ground coverage is 40 percent.\nSetbacks are given in Table 4.' })
const other = P({ chunkIndex: 9, fileName: 'Other.pdf', path: '/utility data/By_Laws/UTTAR PRADESH/other.pdf', text: 'Parking: two spaces per 100 sq m of floor area. Unrelated provision about trees.' })

test('flag: off by default, on only for 1', () => {
  assert.equal(citationsOn({}), false)
  assert.equal(citationsOn({ RAG_CITATIONS: '0' }), false)
  assert.equal(citationsOn({ RAG_CITATIONS: '1' }), true)
})

test('page lookup: payload page wins, then the map, else null (page n/a, never invented)', () => {
  const map = pageMapFromJson({ version: 1, docs: { '/utility data/By_Laws/UTTAR PRADESH/up2025.pdf': [null, [3, 3], null, null, null, [18, 19]] } })
  assert.deepEqual(resolvePage({ path: '/utility data/By_Laws/UTTAR PRADESH/up2025.pdf', chunkIndex: 5, page: 7 } as never, map), { page: 7, pageEnd: 7, source: 'payload' })
  assert.deepEqual(resolvePage({ path: '/utility data/By_Laws/UTTAR PRADESH/up2025.pdf', chunkIndex: 5 } as never, map), { page: 18, pageEnd: 19, source: 'map' })
  assert.deepEqual(resolvePage({ path: '/utility data/By_Laws/UTTAR PRADESH/up2025.pdf', chunkIndex: 4 } as never, map), { page: null, pageEnd: null, source: 'none' })
  assert.deepEqual(resolvePage({ path: '/other.pdf', chunkIndex: 0 } as never, map), { page: null, pageEnd: null, source: 'none' })
  assert.deepEqual(resolvePage({ path: '/other.pdf', chunkIndex: 0 } as never, null), { page: null, pageEnd: null, source: 'none' })
  assert.equal(pageLabel(null, null), 'page n/a')
  assert.equal(pageLabel(18, 18), 'page 18')
  assert.equal(pageLabel(18, 19), 'pages 18-19')
})

test('page map is read from RAG_PAGE_MAP_PATH', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pm-'))
  const f = join(dir, 'map.json')
  writeFileSync(f, JSON.stringify({ version: 1, docs: { '/a.pdf': [[2, 2]] } }))
  const m = loadPageMap({ RAG_PAGE_MAP_PATH: f })
  assert.deepEqual(m?.lookup('/a.pdf', 0), { page: 2, pageEnd: 2 })
  assert.equal(loadPageMap({}), null)
  assert.equal(loadPageMap({ RAG_PAGE_MAP_PATH: join(dir, 'missing.json') }), null)
})

test('edition: year, date and status from the registry fields', () => {
  const e = editionOf(far)
  assert.equal(e.year, 2025); assert.equal(e.date, '2025-07-03'); assert.equal(e.status, 'notified')
  assert.match(e.label, /2025/); assert.match(e.label, /notified/)
  assert.equal(editionOf(P({})).label, 'edition n/a')
})

test('citations come from the passages the answer used, not all of them; quote is verbatim and short', () => {
  const answer = 'The FAR is 1.75 for a plot above 1000 sq m [1].'
  const cs = buildCitations(answer, [far, other], null)
  assert.equal(cs.length, 1)
  assert.equal(cs[0]!.file, 'UP Byelaws 2025.pdf')
  assert.equal(cs[0]!.n, 1)
  assert.ok(cs[0]!.quote.length <= 240)
  assert.ok((far as { text: string }).text.includes(cs[0]!.quote.replace(/…$/, '')))
  assert.match(cs[0]!.quote, /1\.75/)
  assert.equal(cs[0]!.page, null)
  assert.equal(cs[0]!.pageLabel, 'page n/a')
  assert.equal(cs[0]!.score, 0.9)
})

test('a very long passage still gives a quote of at most 240 chars', () => {
  const long = P({ text: 'The FAR is 1.75 ' + 'word '.repeat(300) })
  const cs = buildCitations('FAR 1.75 [1]', [long], null)
  assert.ok(cs[0]!.quote.length <= 240)
})

test('page from the payload and from the map', () => {
  const withPage = { ...(far as object), page: 18, pageEnd: 19, anchor: { pdf: 'up2025.pdf', page: 18, bbox: [1, 2, 3, 4] } } as never
  const cs = buildCitations('FAR 1.75 [1]', [withPage], null)
  assert.equal(cs[0]!.page, 18); assert.equal(cs[0]!.pageEnd, 19); assert.equal(cs[0]!.pageLabel, 'pages 18-19')
  assert.deepEqual(cs[0]!.anchor, { pdf: 'up2025.pdf', page: 18, bbox: [1, 2, 3, 4] })
  const map = pageMapFromJson({ version: 1, docs: { '/utility data/By_Laws/UTTAR PRADESH/up2025.pdf': [null, null, null, null, null, [18, 18]] } })
  assert.equal(buildCitations('FAR 1.75 [1]', [far], map)[0]!.page, 18)
})

test('answered: a figure that is in the cited passage keeps the answer, with citations', () => {
  const r = finalizeCitedAnswer({ question: 'FAR for a 2000 sq m plot in Uttar Pradesh', draft: 'The FAR is 1.75 [1].', retrieval: retrieval([far, other]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'answered')
  if (r.outcome === 'answered') { assert.equal(r.citations.length, 1); assert.match(r.text, /1\.75/) }
})

test('not_found: no passages', () => {
  const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: '', retrieval: retrieval([]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
  if (r.outcome === 'not_found') { assert.equal(r.reason, 'no_passages'); assert.match(r.text, /I could not find this in the bylaws I searched/) }
})

test('not_found: every passage below the relevance threshold', () => {
  const weak = P({ score: 0.4, text: 'FAR 1.75 [x]' })
  const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: 'The FAR is 1.75 [1].', retrieval: retrieval([weak]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
  if (r.outcome === 'not_found') assert.equal(r.reason, 'below_threshold')
})

test('not_found: a figure in the draft is in no cited passage', () => {
  const r = finalizeCitedAnswer({ question: 'FAR for a 2000 sq m plot in Uttar Pradesh', draft: 'The FAR is 2.25 [1].', retrieval: retrieval([far, other]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
  if (r.outcome === 'not_found') { assert.equal(r.reason, 'number_mismatch'); assert.ok(!/2\.25/.test(r.text)) }
})

test('not_found: the model returns the marker', () => {
  for (const marker of [NOT_FOUND_MARKER, ' NOT_FOUND. ', 'NOT_IN_DOCUMENTS']) {
    const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: marker, retrieval: retrieval([far]), minScore: 0.5, pageMap: null })
    assert.equal(r.outcome, 'not_found', marker)
    if (r.outcome === 'not_found') assert.equal(r.reason, 'model_not_found')
  }
})

test('never an uncited numeric answer', () => {
  const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: 'The FAR is 1.75.', retrieval: retrieval([far]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
  if (r.outcome === 'not_found') assert.equal(r.reason, 'no_citation')
})

test('a citation of a passage the model was not given is not a citation', () => {
  const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: 'The FAR is 1.75 [4].', retrieval: retrieval([far]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
})

test('not_found text names the documents and states searched and gives one suggestion', () => {
  const r = finalizeCitedAnswer({ question: 'what is the FAR', draft: NOT_FOUND_MARKER, retrieval: { query: 'what is the FAR', passages: [far, other] as never }, minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
  if (r.outcome !== 'not_found') return
  assert.deepEqual(r.searched.documents, ['UP Byelaws 2025.pdf', 'Other.pdf'])
  assert.ok(r.searched.states.includes('Uttar Pradesh'))
  assert.match(r.text, /UP Byelaws 2025\.pdf/); assert.match(r.text, /Uttar Pradesh/)
  assert.match(r.suggestion ?? '', /state/i)
  assert.equal((r.text.match(/Suggestion:/g) ?? []).length, 1)
})

test('suggestion: state present, use missing -> asks for the use; nothing missing -> no suggestion', () => {
  const t1 = notFoundText({ question: 'FAR in Uttar Pradesh', documents: [], states: ['Uttar Pradesh'], scope: 'state' })
  assert.match(t1.suggestion ?? '', /use/i)
  const t2 = notFoundText({ question: 'FAR for a hospital on a 2000 sq m plot in Uttar Pradesh', documents: [], states: ['Uttar Pradesh'], scope: 'state' })
  assert.equal(t2.suggestion, null)
  const t3 = notFoundText({ question: 'FAR for a hospital in Uttar Pradesh', documents: [], states: ['Uttar Pradesh'], scope: 'state' })
  assert.match(t3.suggestion ?? '', /plot size/i)
})

test('citedPayload: flag off leaves the output unchanged (null), on returns the structure', () => {
  const args = { question: 'FAR in UP', draft: 'The FAR is 1.75 [1].', retrieval: retrieval([far]), minScore: 0.5, pageMap: null }
  assert.equal(citedPayload(args, {}), null)
  const on = citedPayload(args, { RAG_CITATIONS: '1' })
  assert.equal(on?.outcome, 'answered')
})

import { planOps, writeRefusal } from '../../lib/rag/citations/page-plan'

test('page payload plan: groups by document+page, skips low confidence and unmapped chunks', () => {
  const rows = [
    { path: '/a.pdf', chunkIndex: 0, page: 1, pageEnd: 1, confidence: 1, method: 'exact' },
    { path: '/a.pdf', chunkIndex: 1, page: 1, pageEnd: 1, confidence: 0.95, method: 'anchors' },
    { path: '/a.pdf', chunkIndex: 2, page: 2, pageEnd: 3, confidence: 0.7, method: 'start_only' },
    { path: '/a.pdf', chunkIndex: 3, page: 2, pageEnd: 2, confidence: 0.5, method: 'interpolated' },
    { path: '/a.pdf', chunkIndex: 4, page: null, pageEnd: null, confidence: 0, method: 'no_usable_text_layer' },
  ]
  const ops = planOps(rows, 0.7)
  assert.equal(ops.length, 2)
  assert.deepEqual(ops[0]!.chunkIndexes, [0, 1])
  assert.equal(ops.reduce((n, o) => n + o.chunkIndexes.length, 0), 3)
})

test('page payload write is refused unless explicitly confirmed, and never on a live collection by default', () => {
  const env = { CONFIRM_PAGE_WRITE: 'yes', QDRANT_URL: 'http://x' }
  assert.ok(writeRefusal({ write: false, collection: 'dev_x', allowLive: false }, env))
  assert.ok(writeRefusal({ write: true, collection: 'dev_x', allowLive: false }, {}))
  assert.ok(writeRefusal({ write: true, collection: 'trijya_bylaws_e5', allowLive: false }, env))
  assert.ok(writeRefusal({ write: true, collection: 'dev_x', allowLive: false }, { CONFIRM_PAGE_WRITE: 'yes' }))
  assert.equal(writeRefusal({ write: true, collection: 'dev_x', allowLive: false }, env), null)
}
)

import { FIGURE_NOT_FOUND } from '../../lib/rag/verify-numbers'
import { buildAnswerMessages } from '../../lib/rag/answer'

test('not_found when the number check already replaced a figure', () => {
  const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: `The FAR is ${FIGURE_NOT_FOUND} [1].`, retrieval: retrieval([far]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'not_found')
})

test('an added passage with score 0 (an amending document) is not blanked by the threshold', () => {
  const amend = P({ chunkIndex: 12, score: 0, fileName: 'GO 2026.pdf', text: 'The FAR in Table 3 is substituted by 2.00.' })
  const r = finalizeCitedAnswer({ question: 'FAR in UP', draft: 'The FAR is 2.00 [2].', retrieval: retrieval([far, amend]), minScore: 0.5, pageMap: null })
  assert.equal(r.outcome, 'answered')
})

test('prompt contract: NOT_FOUND instruction only with the flag; flag off leaves the prompt unchanged', () => {
  const r = { source: 'bylaws', query: 'q', passages: [far], requirement: null, allMatched: true } as never
  const text = (m: Array<{ role: string; content: unknown }>) => m.filter((x) => x.role === 'system').map((x) => String(x.content)).join('\n')
  const prev = process.env.RAG_CITATIONS
  try {
    delete process.env.RAG_CITATIONS
    const off = text(buildAnswerMessages(r, 'FAR in UP', [], 'Org') as never)
    assert.ok(!off.includes('CITATION CONTRACT'))
    process.env.RAG_CITATIONS = '1'
    const on = text(buildAnswerMessages(r, 'FAR in UP', [], 'Org') as never)
    assert.ok(on.includes('reply exactly NOT_FOUND'))
    assert.ok(on.startsWith(off))
  } finally { if (prev === undefined) delete process.env.RAG_CITATIONS; else process.env.RAG_CITATIONS = prev }
})

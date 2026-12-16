/**
 * DRY RUN: how scanned/OCR'd documents would become indexed points. NO network
 * call of any kind: the embedding and the sparse vector are stubbed (zero dense
 * vector, one-term placeholder sparse), Qdrant is a recording stub. Reads only
 * local files (Forge Documents forge-doc/1 and the OCR mirror page list).
 *
 *   tsx scripts/scan-index-dryrun.ts [--forge-docs DIR] [--page-list FILE] [--out DIR]
 *        [--readers ocr-dots,kruti] [--tier1-only] [--collection NAME]
 *
 * Design: D:/dev/_output/rig-forge/2026-12-16/step0/writer-guard/scan-indexing.md
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { chunkText, cleanPassage, substantiveChunks } from '../lib/rag/chunk'
import { writeChunks, type PointWriter, type SparseClient, type WritableChunk, type WritePoint } from '../lib/rag/index-guard'
import { createCollectionInfoCache } from '../lib/rag/index-guard'

const arg = (name: string, d: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1]! : d }
const STEP4 = 'D:/dev/_output/rig-forge/2026-12-16/step0/step4'
const DOCS = arg('--forge-docs', `${STEP4}/forge-docs`)
const PAGE_LIST = arg('--page-list', `${STEP4}/ocr-mirror/page-list.jsonl`)
const OUT = arg('--out', 'D:/dev/_output/rig-forge/2026-12-16/step0/writer-guard')
const READERS = new Set(arg('--readers', 'ocr-dots,kruti').split(','))
const TIER1_ONLY = process.argv.includes('--tier1-only')
const COLLECTION = arg('--collection', 'bylaws_hybrid_v1_20261215_cand')
const DIM = 1024
const SKIP_TYPES = new Set(['page_header', 'page_footer', 'figure'])

interface Block { type: string; text: string; reading_order: number }
interface Page { page: number; reader: string; blocks: Block[]; quality: { needs_retry?: boolean; garbled?: boolean } }
interface ForgeDoc { schema_version: string; doc_id: string; pages: Page[] }

/** HTML table (dots.ocr output) -> one line per row, cells joined by " | ". */
export function tableText(html: string): string {
  if (!/<t[dhr]/i.test(html)) return html
  return html
    .replace(/<\/tr>/gi, '\n').replace(/<\/t[dh]>\s*<t[dh][^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n')
}

export function pageText(p: Page): string {
  return [...p.blocks]
    .filter((b) => !SKIP_TYPES.has(b.type) && b.text.trim())
    .sort((a, b) => a.reading_order - b.reading_order)
    .map((b) => (b.type === 'table' ? tableText(b.text) : b.text.trim()))
    .join('\n\n')
}

/**
 * Chunks of one document's selected pages, today's algorithm (chunkText, 1200/150, MIN letters) run PER PAGE so every
 * chunk has exactly one `page`; the overlap is written once (cleanPassage); chunkIndex runs on across pages.
 */
export function chunkPages(pages: Array<{ page: number; reader: string; text: string }>): Array<{ chunkIndex: number; text: string; page: number; reader: string }> {
  const out: Array<{ chunkIndex: number; text: string; page: number; reader: string }> = []
  let skipped = 0
  for (const pg of pages) {
    const { kept, skipped: s } = substantiveChunks(chunkText(pg.text))
    skipped += s
    for (const c of kept) out.push({ chunkIndex: out.length, text: cleanPassage(c.text), page: pg.page, reader: pg.reader })
  }
  void skipped
  return out
}

async function main() {
  const tier = new Map<string, number>()
  for (const l of readFileSync(PAGE_LIST, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(l) as { pdf: string; page: number; tier: number }
    tier.set(`${r.pdf.replace(/\.pdf$/, '')}#${r.page}`, r.tier)
  }
  const tier1Pages = [...tier.values()].filter((t) => t === 1).length

  const files = readdirSync(DOCS).filter((f) => f.endsWith('.forge.json')).sort()
  const writes: WritePoint[] = []
  const writer: PointWriter = { async upsert(_c, pts) { writes.push(...pts) }, async retrieve() { return [] } }
  // Stubs: no embedding service, no rag-core.
  const sparse: SparseClient = { async sparseDocuments(texts) { return texts.map(() => ({ indices: [0], values: [0] })) } }
  const info = createCollectionInfoCache({ async getCollection() { return { config: { params: { vectors: { size: DIM, distance: 'Cosine' }, sparse_vectors: { bm25: {} } } } } } })

  const stats = { docs: 0, docsIndexed: 0, pagesByReader: {} as Record<string, number>, pagesSelected: 0, pagesEmptyAfterFilter: 0, tier1PagesSelected: 0, tier1Docs: new Set<string>(), chunks: 0, chars: 0, needsRetryPagesSelected: 0 }
  const perDoc: Array<Record<string, unknown>> = []
  const sample: Array<Record<string, unknown>> = []
  let net = 0

  for (const f of files) {
    const doc = JSON.parse(readFileSync(join(DOCS, f), 'utf8')) as ForgeDoc
    if (doc.schema_version !== 'forge-doc/1') throw new Error(`${f}: not forge-doc/1`)
    stats.docs++
    for (const p of doc.pages) stats.pagesByReader[p.reader] = (stats.pagesByReader[p.reader] ?? 0) + 1
    const sel = doc.pages.filter((p) => READERS.has(p.reader) && (!TIER1_ONLY || tier.get(`${doc.doc_id}#${p.page}`) === 1))
    const pages = sel.map((p) => ({ page: p.page, reader: p.reader, text: pageText(p) })).filter((p) => p.text.trim())
    stats.pagesSelected += pages.length
    stats.pagesEmptyAfterFilter += sel.length - pages.length
    for (const p of sel) {
      if (p.quality.needs_retry) stats.needsRetryPagesSelected++
      if (tier.get(`${doc.doc_id}#${p.page}`) === 1) { stats.tier1PagesSelected++; stats.tier1Docs.add(doc.doc_id) }
    }
    const chunks = chunkPages(pages)
    if (!chunks.length) continue
    stats.docsIndexed++
    stats.chunks += chunks.length
    const before = writes.length
    const wc: WritableChunk[] = chunks.map((c) => ({
      organizationId: 'trijya', server: 'bylaws', path: `ocr://${doc.doc_id}` /* PLACEHOLDER: the real registry path decides the point ids */,
      fileName: `${doc.doc_id}.pdf`, chunkIndex: c.chunkIndex, text: c.text, vector: new Array(DIM).fill(0),
      extra: { page: c.page, reader: c.reader, source: 'ocr-scan', docId: doc.doc_id },
    }))
    await writeChunks(wc, COLLECTION, {
      info, writer, sparse, idOf: (c) => `${c.path}#${c.chunkIndex}`, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '1' }, log: () => {},
    })
    for (const c of chunks) { stats.chars += c.text.length; net++ }
    perDoc.push({ docId: doc.doc_id, pages: pages.length, chunks: chunks.length, points: writes.length - before, readers: [...new Set(pages.map((p) => p.reader))] })
    if (sample.length < 3) sample.push({ ...writes[before]!, vector: '[1024 zeros dense, placeholder bm25]' })
  }

  const lens = writes.map((w) => (w.payload.text as string).length).sort((a, b) => a - b)
  const result = {
    collection: COLLECTION, network_calls: 0, readers: [...READERS], tier1Only: TIER1_ONLY, forgeDocs: stats.docs, pageListPages: tier.size, pageListTier1Pages: tier1Pages,
    pagesByReaderAllDocs: stats.pagesByReader, pagesSelected: stats.pagesSelected, pagesSelectedButEmpty: stats.pagesEmptyAfterFilter,
    tier1PagesSelected: stats.tier1PagesSelected, tier1DocsSelected: stats.tier1Docs.size, needsRetryPagesSelected: stats.needsRetryPagesSelected,
    docsWithChunks: stats.docsIndexed, chunks: stats.chunks, points: writes.length, pointsHaveBothVectors: writes.every((w) => typeof w.vector === 'object' && !Array.isArray(w.vector) && '' in w.vector && 'bm25' in w.vector),
    chunkChars: { min: lens[0] ?? 0, median: lens[Math.floor(lens.length / 2)] ?? 0, max: lens[lens.length - 1] ?? 0, total: stats.chars },
    payloadKeys: [...new Set(writes.flatMap((w) => Object.keys(w.payload)))].sort(),
  }
  mkdirSync(OUT, { recursive: true })
  const tag = `${TIER1_ONLY ? 'tier1' : 'all'}-${[...READERS].join('+')}`
  writeFileSync(join(OUT, `scan-dryrun-${tag}.json`), JSON.stringify({ result, perDoc, sample }, null, 1))
  console.log(JSON.stringify(result, null, 1))
  void net
}

if (process.argv[1] && /scan-index-dryrun/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1) })

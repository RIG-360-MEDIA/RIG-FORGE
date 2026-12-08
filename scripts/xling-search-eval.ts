/**
 * Cross-language search eval (gaps C1, C2): the same question in English,
 * Hindi, Hinglish and romanised Hindi should find the same passages.
 * Extends the audit probe (rag-audit/04-crosslingual-probe.txt, overlap 0-2 of 8).
 *
 * Paths compared, through the app's own code:
 *   old: dense e5 top-8 on the dev bylaws collection (the audit's probe)
 *   new: lib/rag/hybrid.ts (variants, dense + BM25, RRF, rerank) on its hybrid copy
 *
 * Metrics per language, averaged over the question sets:
 *   overlap@8  passages shared with the English question's top 8 (same path)
 *   MRR@8      1 / rank of the first passage that meets every part of the
 *              question (lib/rag/query-match matchPassage on the English
 *              question's parts). An automatic proxy for relevance, not the
 *              gold set (that needs architects, G1); stated in the report.
 *
 * Read-only. Usage (from the repo root, .env.local present):
 *   npx tsx scripts/xling-search-eval.ts [outDir]
 * Env: RAG_CORE_URL (default: the connector /rag route; an SSH forward works too),
 * EVAL_OLD_COLLECTION (dev_trijya_bylaws_e5), EVAL_NEW_COLLECTION
 * (dev_trijya_bylaws_e5_hybrid). Refuses collection names not starting dev_.
 */
import fs from 'node:fs'
import path from 'node:path'

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]
}
const OLD = process.env.EVAL_OLD_COLLECTION ?? 'dev_trijya_bylaws_e5'
const NEW = process.env.EVAL_NEW_COLLECTION ?? 'dev_trijya_bylaws_e5_hybrid'
if (!OLD.startsWith('dev_') || !NEW.startsWith('dev_')) throw new Error('eval runs on dev_ collections only')
const ORG = process.env.EVAL_ORG ?? 'trijya'
const OUT = process.argv[2] ?? 'D:/dev/_output/rig-forge/2026-12-08/search-eval'
const K = 8

type Lang = 'en' | 'hi' | 'hinglish' | 'roman'
const SETS: Array<{ name: string; q: Record<Lang, string> }> = [
  { name: 'far_residential_dehradun', q: {
    en: 'What is the maximum FAR for a residential plot of 200 square metres in Dehradun?',
    hi: 'देहरादून में 200 वर्ग मीटर के आवासीय भूखंड के लिए अधिकतम एफएआर कितना है?',
    hinglish: 'Dehradun me 200 sq m residential plot ka max FAR kitna hai?',
    roman: 'dehradun mein 200 varg meter aawasiya bhukhand ka adhiktam far kitna hai',
  } },
  { name: 'front_setback_300', q: {
    en: 'What is the minimum front setback for a plot up to 300 square metres?',
    hi: '300 वर्ग मीटर तक के भूखंड के लिए न्यूनतम अग्र सेटबैक क्या है?',
    hinglish: '300 sqm tak ke plot ka front setback kitna chahiye?',
    roman: '300 varg meter tak ke bhukhand ka nyuntam aage ka setback kitna hai',
  } },
  { name: 'parking_commercial', q: {
    en: 'Parking requirement for commercial buildings per 100 square metres of floor area',
    hi: 'वाणिज्यिक भवनों के लिए प्रति 100 वर्ग मीटर पार्किंग की आवश्यकता',
    hinglish: 'commercial building me har 100 sqm pe kitni parking chahiye',
    roman: 'vanijyik bhawan me prati 100 varg meter kitni parking chahiye',
  } },
  { name: 'coverage_residential_500', q: {
    en: 'What is the maximum ground coverage for a residential plot of 500 square metres?',
    hi: '500 वर्ग मीटर के आवासीय भूखंड के लिए अधिकतम भू-आच्छादन कितना है?',
    hinglish: '500 sqm residential plot pe max ground coverage kitna allowed hai?',
    roman: '500 varg meter aawasiya bhukhand ka adhiktam bhu aachhadan kitna hai',
  } },
  { name: 'height_residential', q: {
    en: 'What is the maximum building height allowed for a residential building?',
    hi: 'आवासीय भवन की अधिकतम ऊंचाई कितनी अनुमन्य है?',
    hinglish: 'residential building ki max height kitni allowed hai?',
    roman: 'aawasiya bhawan ki adhiktam unchai kitni ho sakti hai',
  } },
  { name: 'setback_commercial_800', q: {
    en: 'What are the setbacks for a commercial plot of 800 square metres?',
    hi: '800 वर्ग मीटर के वाणिज्यिक भूखंड के लिए सेटबैक क्या हैं?',
    hinglish: '800 sqm commercial plot ke setbacks kya hain?',
    roman: '800 varg meter vanijyik bhukhand ke setback kya hain',
  } },
  { name: 'far_commercial_1000', q: {
    en: 'What is the FAR for a commercial plot of 1000 square metres?',
    hi: '1000 वर्ग मीटर के वाणिज्यिक भूखंड का एफएआर क्या है?',
    hinglish: '1000 sqm commercial plot ka FAR kya hai?',
    roman: '1000 varg meter vanijyik bhukhand ka far kya hai',
  } },
  { name: 'coverage_industrial_2000', q: {
    en: 'Maximum ground coverage for an industrial plot of 2000 square metres',
    hi: '2000 वर्ग मीटर के औद्योगिक भूखंड के लिए अधिकतम भू-आच्छादन',
    hinglish: '2000 sqm industrial plot ke liye max ground coverage kitna hai',
    roman: '2000 varg meter audyogik bhukhand ke liye adhiktam bhu aachhadan kitna hai',
  } },
]
const LANGS: Lang[] = ['en', 'hi', 'hinglish', 'roman']

interface Hit { id: string; text: string; fileName: string }

async function main() {
  const q = await import('../lib/rag/qdrant')
  const { embedQuery } = await import('../lib/rag/embeddings')
  const { analyzeQuery, matchPassage, isConstrained } = await import('../lib/rag/query-match')
  const { pointIdOf } = { pointIdOf: (h: { server: string; path: string; chunkIndex: number }) => `${h.server}\u0000${h.path}\u0000${h.chunkIndex}` }

  const oldSearch = async (text: string): Promise<{ hits: Hit[]; ms: number }> => {
    const t0 = Date.now()
    const hits = await q.searchChunks(ORG, await embedQuery(text), K, OLD, 0)
    return { hits: hits.map((h) => ({ id: pointIdOf(h), text: h.text, fileName: h.fileName })), ms: Date.now() - t0 }
  }
  const { resetRagCorePause } = await import('../lib/rag/hybrid')
  let rerankFallbacks = 0
  const warn = console.warn.bind(console)
  console.warn = (...a: unknown[]) => { if (String(a[0]).startsWith('[hybrid] rerank failed')) rerankFallbacks++; warn(...a) }
  let retries = 0
  const newSearch = async (text: string): Promise<{ hits: Hit[]; ms: number }> => {
    process.env.RAG_HYBRID = '1'
    // The office link drops now and then (Cloudflare 502). The app then falls
    // back to dense search, which must not be scored as the new path: wait,
    // retry once, and count it in the report.
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = Date.now()
      const hits = await q.searchWithRagCore(ORG, text, K, NEW)
      if (hits) return { hits: hits.map((h) => ({ id: pointIdOf(h), text: h.text, fileName: h.fileName })), ms: Date.now() - t0 }
      retries++
      console.warn(`[eval] hybrid path fell back for "${text.slice(0, 40)}"; retrying in 65 s`)
      await new Promise((r) => setTimeout(r, 65_000))
      resetRagCorePause()
    }
    throw new Error('hybrid path returned null twice (rag-core or tunnel down); refusing to report it as the new path')
  }

  // End-to-end app path: what a user's search returns (row matcher on top).
  const appSearch = (collection: string, hybrid: boolean) => async (text: string): Promise<{ hits: Hit[]; ms: number }> => {
    const t0 = Date.now()
    process.env.RAG_HYBRID = hybrid ? '1' : '0'
    const r = await q.searchChunksConstrained(ORG, await embedQuery(text), text, K, collection)
    return { hits: r.hits.map((h) => ({ id: pointIdOf(h), text: h.text, fileName: h.fileName })), ms: Date.now() - t0 }
  }
  const fusedSearch = async (text: string) => {
    process.env.RAG_HYBRID_RERANK = '0'
    try { return await newSearch(text) } finally { delete process.env.RAG_HYBRID_RERANK }
  }
  const PATHS = [
    ['old', oldSearch], ['new', newSearch], ['fused', fusedSearch], ['app-old', appSearch(OLD, false)], ['app-new', appSearch(NEW, true)],
  ] as const
  type PathName = typeof PATHS[number][0]

  const rows: Array<{ set: string; lang: Lang; path: PathName; overlap: number | null; rr: number; ms: number; top: string[] }> = []
  for (const s of SETS) {
    const c = analyzeQuery(s.q.en)
    const relevant = (h: Hit) => isConstrained(c) && !!matchPassage(h.text, c)
    for (const [label, run] of PATHS) {
      const results = {} as Record<Lang, { hits: Hit[]; ms: number }>
      for (const lang of LANGS) results[lang] = await run(s.q[lang])
      const en = new Set(results.en.hits.map((h) => h.id))
      for (const lang of LANGS) {
        const r = results[lang]
        const first = r.hits.findIndex(relevant)
        rows.push({
          set: s.name, lang, path: label,
          overlap: lang === 'en' ? null : r.hits.filter((h) => en.has(h.id)).length,
          rr: first >= 0 ? 1 / (first + 1) : 0, ms: r.ms,
          top: [...new Set(r.hits.slice(0, 4).map((h) => h.fileName.slice(0, 40)))],
        })
      }
      console.log(`${s.name} ${label}: overlap ${LANGS.slice(1).map((l) => rows.find((x) => x.set === s.name && x.path === label && x.lang === l)!.overlap).join(', ')}`)
    }
  }

  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  const summary = PATHS.flatMap(([p]) => LANGS.map((lang) => {
    const pick = rows.filter((r) => r.lang === lang && r.path === p)
    return { path: p, lang, overlap: lang === 'en' ? null : mean(pick.map((r) => r.overlap ?? 0)), mrr: mean(pick.map((r) => r.rr)), ms: Math.round(mean(pick.map((r) => r.ms))) }
  }))
  const f = (x: number | null, d = 2) => (x === null ? '-' : x.toFixed(d))
  const stamp = new Date().toISOString()
  const md = [
    `# Cross-language search eval (C1, C2) - ${stamp}`,
    '',
    `Old path: dense e5 top-${K} on \`${OLD}\` (the audit probe). New path: lib/rag/hybrid.ts on \`${NEW}\` (variants incl. both-language restatements, dense + BM25, RRF k=60, bge-reranker-v2-m3 on the fused top 40).`,
    `rag-core reached via ${process.env.RAG_CORE_URL ? 'RAG_CORE_URL (direct, e.g. SSH forward)' : 'the connector /rag route'}.`,
    `Retries after a fallback (tunnel or rag-core outage): ${retries}. Searches where the reranker failed and fused order was used: ${rerankFallbacks}.`,
    `${SETS.length} question sets x 4 languages. overlap@${K}: passages shared with the English question's top ${K} on the same path (audit baseline 0-2). MRR@${K}: first passage meeting every part of the question per lib/rag/query-match (automatic proxy, not the gold set).`,
    '',
    'Paths: old = dense top-8 (audit probe); new = hybrid with rerank; fused = hybrid without rerank (ablation); app-old / app-new = the app searchChunksConstrained (row matcher on top) with RAG_HYBRID off / on.',
    '',
    '| Path | Language | overlap@8 | MRR@8 | ms |',
    '|---|---|---|---|---|',
    ...summary.map((s) => `| ${s.path} | ${s.lang} | ${f(s.overlap)} | ${f(s.mrr)} | ${s.ms} |`),
    '',
    '## Per question set',
    '',
    '| Set | Language | Path | overlap@8 | RR | ms | top files |',
    '|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.set} | ${r.lang} | ${r.path} | ${r.overlap ?? '-'} | ${r.rr.toFixed(2)} | ${r.ms} | ${r.top.join('; ')} |`),
    '',
  ].join('\n')
  fs.mkdirSync(OUT, { recursive: true })
  const base = path.join(OUT, `xling-eval-${stamp.replace(/[:.]/g, '-')}`)
  fs.writeFileSync(`${base}.md`, md)
  fs.writeFileSync(`${base}.json`, JSON.stringify({ stamp, old: OLD, new: NEW, k: K, retries, rerankFallbacks, summary, rows }, null, 2))
  console.log(md.split('## Per question set')[0])
  console.log(`report: ${base}.md`)
  try { const { prisma } = await import('../lib/db'); await prisma.$disconnect() } catch { /* not loaded */ }
}

main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 400)); process.exit(1) })

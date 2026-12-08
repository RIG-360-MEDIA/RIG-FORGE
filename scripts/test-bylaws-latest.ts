/**
 * Offline regression test for the client's Priority-1 issue (brief 30 Nov
 * 2026): answers must come from the LATEST document, and no figure may be
 * shown that is not in a cited passage. Fake Qdrant + fake embedder + fake
 * model, through the real Qdrant client and the real answer pipeline:
 *
 *   npx tsx scripts/test-bylaws-latest.ts
 *
 * The index holds MDDA's 2011 bylaws (superseded) and 2025 bylaws, both with
 * the commercial setback table, the 2011 one scored HIGHER, with registry
 * fields in the payloads as scripts/registry-sync-payload.ts writes them
 * (lib/registry/payload.ts). A second organisation has the same documents
 * WITHOUT registry fields: search must behave as before there (production
 * before the owner-approved sync).
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { registryPayloads, type RegistryRow } from '../lib/registry/payload'

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))

let pass = 0, fail = 0
const check = (label: string, cond: boolean, detail = '') => {
  cond ? pass++ : fail++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
}

const DIR = '/utility data/By_Laws/MDDA UTTARAKHAND'
const OLD = `${DIR}/MDDA Building Bye-laws 2011.pdf`
const NEW = `${DIR}/MDDA Building Bye-laws 2025.pdf`
const ZONING = `${DIR}/MDDA Zoning Regulations 2016.pdf`
const ZONING_GO = `${DIR}/GO zoning amendment 2023.pdf`

const setbackTable = (rows: string) =>
  `Commercial / office buildings\nMinimum setbacks shall be as follows:\n\nPlot area (sq m)\nFront\nRear\nSide-1\nSide-2\n${rows}`

interface Point { id: string; org: string; path: string; chunkIndex: number; score: number; text: string }
const points: Point[] = []
const add = (org: string, p: string, chunkIndex: number, score: number, text: string) =>
  points.push({ id: `${points.length}`, org, path: p, chunkIndex, score, text })

for (const org of ['trijya', 'plain-org']) {
  add(org, OLD, 0, 0.8, 'Mussoorie Dehradun Development Authority Building Bye-laws 2011. Notification dated 12.04.2011.')
  // The old table: different figures, a 1000-1500 row the new one lacks, scored higher.
  add(org, OLD, 1, 0.95, setbackTable('up to 600\n6.0\n2.0\n2.0\n-\n600-1000\n7.0\n3.0\n3.0\n-\n1000-1500\n9.0\n4.5\n4.5\n-'))
  add(org, OLD, 2, 0.97, 'Basement: a basement may extend to the plot line (2011 rule).')
  add(org, NEW, 0, 0.8, 'MDDA Building Bye-laws 2025. G.O. No. 112/V-2/2025 dated 01.04.2025.')
  add(org, NEW, 1, 0.86, setbackTable('up to 600\n7.5\n3.0\n3.0\n-\n600-1000\n8.0\n3.0\n3.0\n-'))
  add(org, NEW, 2, 0.84, 'Basement: a basement shall stay within the setback lines, with ventilation and fire safety.')
  add(org, ZONING, 0, 0.9, 'Zoning height limit near the airport funnel: 15 m for all buildings.')
  add(org, ZONING_GO, 0, 0.83, 'Amendment 2023: the zoning height limit near the airport funnel is 12 m.')
}

// Registry rows as the sandbox would hold them after review.
const rows: RegistryRow[] = [
  { id: 'd-old', server: 'WD', path: OLD, fileName: 'MDDA Building Bye-laws 2011.pdf', status: 'superseded', familyId: 'fam-b', supersedesId: null, amendsId: null, effectiveFrom: '2011-04-12', year: 2011, dateSource: 'title_page', reviewStatus: 'approved' },
  { id: 'd-new', server: 'WD', path: NEW, fileName: 'MDDA Building Bye-laws 2025.pdf', status: 'notified', familyId: 'fam-b', supersedesId: 'd-old', amendsId: null, effectiveFrom: '2025-04-01', year: 2025, dateSource: 'title_page', reviewStatus: 'approved' },
  { id: 'd-zon', server: 'WD', path: ZONING, fileName: 'MDDA Zoning Regulations 2016.pdf', status: 'amended', familyId: 'fam-z', supersedesId: null, amendsId: null, effectiveFrom: '2016-07-01', year: 2016, dateSource: 'title_page', reviewStatus: 'approved' },
  { id: 'd-go', server: 'WD', path: ZONING_GO, fileName: 'GO zoning amendment 2023.pdf', status: 'notified', familyId: 'fam-z', supersedesId: null, amendsId: 'd-zon', effectiveFrom: '2023-03-15', year: 2023, dateSource: 'file_name_estimated', reviewStatus: 'approved' },
]
const registry = registryPayloads(rows)
const registryFor = (p: Point) => {
  if (p.org !== 'trijya') return {}
  const row = rows.find((r) => r.path === p.path)
  return row ? { ...registry.get(row.id)! } : {}
}

type Cond = { key: string; match?: { value?: unknown; any?: unknown[] }; range?: { gte?: number } }
const field = (p: Point, key: string): unknown =>
  key === 'organizationId' ? p.org : key === 'path' ? p.path : key === 'chunkIndex' ? p.chunkIndex : key === 'server' ? 'WD' : undefined
const passes = (p: Point, filter?: { must?: Cond[] }) => (filter?.must ?? []).every((c) => {
  const v = field(p, c.key)
  if (c.match && 'value' in c.match) return v === c.match.value
  if (c.match && 'any' in c.match) return (c.match.any ?? []).includes(v)
  if (c.range) return typeof v === 'number' && (c.range.gte === undefined || v >= c.range.gte)
  throw new Error(`fake qdrant: unsupported condition ${JSON.stringify(c)}`)
})
const payload = (p: Point) => ({ organizationId: p.org, server: 'WD', path: p.path, fileName: p.path.split('/').pop(), chunkIndex: p.chunkIndex, text: p.text, ...registryFor(p) })

const searches: Array<{ must?: Cond[] }> = []

type Role = 'draft' | 'verify' | 'general'
const llmCalls: Array<{ role: Role; system: string }> = []
const llm: Record<Role, string> = { draft: '', verify: '', general: '' }
const roleOf = (system: string): Role => (/you check the draft below/.test(system) ? 'verify' : /from your own knowledge/.test(system) ? 'general' : 'draft')
function llmReply(res: http.ServerResponse, body: { messages: Array<{ role: string; content: unknown }> }) {
  const text = (c: unknown) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: { text?: string }) => p.text ?? '').join('') : '')
  const system = body.messages.filter((m) => m.role === 'system').map((m) => text(m.content)).join('\n')
  const role = roleOf(system)
  llmCalls.push({ role, system })
  res.setHeader('content-type', 'text/event-stream')
  const chunk = (delta: object, finish: string | null) =>
    `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'forgie', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  res.write(chunk({ role: 'assistant', content: '' }, null))
  for (const p of llm[role].match(/[\s\S]{1,7}/g) ?? []) res.write(chunk({ content: p }, null))
  res.write(chunk({}, 'stop'))
  res.end('data: [DONE]\n\n')
}
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    const j = body ? JSON.parse(body) : {}
    const url = req.url ?? ''
    const send = (result: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ result, status: 'ok', time: 0 })) }
    if (url === '/v1/chat/completions') return llmReply(res, j)
    if (url === '/embed') {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ vectors: (j.texts as string[]).map(() => [1, 0, 0, 0]) }))
    }
    if (/\/exists$/.test(url)) return send({ exists: true })
    if (/\/index$/.test(url)) return send({ operation_id: 0, status: 'completed' })
    if (/\/points\/search$/.test(url)) {
      searches.push(j.filter)
      const hits = points.filter((p) => passes(p, j.filter) && p.score >= (j.score_threshold ?? 0)).sort((a, b) => b.score - a.score).slice(0, j.limit)
      return send(hits.map((p) => ({ id: p.id, version: 0, score: p.score, payload: payload(p) })))
    }
    if (/\/points\/scroll$/.test(url)) {
      return send({ points: points.filter((p) => passes(p, j.filter)).map((p) => ({ id: p.id, payload: payload(p) })), next_page_offset: null })
    }
    if (/\/points$/.test(url)) return send([])
    res.statusCode = 404
    res.end(JSON.stringify({ status: { error: `fake qdrant: no route ${req.method} ${url}` } }))
  })
})

async function main() {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  Object.assign(process.env, {
    QDRANT_URL: base, QDRANT_API_KEY: '', QDRANT_BYLAWS_COLLECTION: 'trijya_bylaws', QDRANT_COLLECTION: 'nas_documents',
    TRIJYA_NAS_BASE_URL: base, HF_EMBEDDING_DIM: '4', HF_EMBEDDING_MODEL: 'test-model', RAG_MIN_SCORE: '0.8',
    CF_ACCESS_CLIENT_ID: '', CF_ACCESS_CLIENT_SECRET: '',
    ASSISTANT_ENABLED: 'true', ASSISTANT_PROVIDER_ORDER: 'local', RAG_ANSWER_LOCAL_FIRST: 'true',
    LOCAL_LLM_BASE_URL: `${base}/v1`, LOCAL_LLM_MODEL: 'forgie',
    OPENAI_API_KEYS: '', OPENAI_API_KEY: '', GROQ_API_KEYS: '', GEMINI_API_KEYS: '', CEREBRAS_API_KEYS: '',
  })
  const { runWithOrg } = await import('../lib/tenant-context')
  const ans = await import('../lib/rag/answer')
  const inOrg = <T>(org: string, fn: () => Promise<T>) => runWithOrg(org, fn)
  const names = (r: { passages: Array<{ fileName: string; chunkIndex: number }> }) => r.passages.map((p) => `${p.fileName}#${p.chunkIndex}`).join(' | ')
  const Q = 'setback for 500 sq m commercial plot'

  console.log('\n## The older edition never answers when the newer has the row')
  for (const opts of [{ state: 'Uttarakhand' }, {}] as const) {
    searches.length = 0
    const r = await inOrg('trijya', () => ans.retrieve('bylaws', Q, 8, opts))
    const where = 'state' in opts ? 'Uttarakhand chosen' : 'chat (no state)'
    check(`${where}: no passage of the superseded 2011 edition`, !r.passages.some((p) => p.path === OLD), names(r))
    check(`${where}: the first passage given to the model is the 2025 edition's row (7.5 m)`, r.passages[0]?.path === NEW && /7\.5/.test(`${r.passages[0]?.values ?? ''} ${r.passages[0]?.matchedRow ?? ''}`), names(r))
    check(`${where}: no Qdrant search could even return the 2011 edition`, searches.length > 0 && searches.every((f) => (f?.must ?? []).some((c) => c.key === 'path' && Array.isArray(c.match?.any) && !c.match!.any!.includes(OLD))), `${searches.length} searches`)
  }
  const r = await inOrg('trijya', () => ans.retrieve('bylaws', Q, 8, { state: 'Uttarakhand' }))
  const p0 = r.passages[0]!
  check('the passage carries its registry date, source and status', p0.docDate === '2025-04-01' && p0.dateSource === 'title_page' && p0.latestInFamily === true && !p0.superseded, JSON.stringify({ d: p0.docDate, s: p0.dateSource, l: p0.latestInFamily }))
  const prompt = String(ans.buildAnswerMessages(r, Q, [], 'Forge')[0]!.content)
  check('the model sees "dated 01 Apr 2025" and "latest version in the library" on the passage', prompt.includes('MDDA Building Bye-laws 2025.pdf (Uttarakhand bylaws) (dated 01 Apr 2025) [latest version in the library]'), prompt.split('\n').find((l) => l.startsWith('[1]')) ?? '')

  console.log('\n## Plain search path (no table row) also leaves the superseded edition out')
  const b = await inOrg('trijya', () => ans.retrieve('bylaws', 'basement rules', 8, { state: 'Uttarakhand' }))
  check('"basement rules": the 2011 basement passage (scored highest) is not given', !b.passages.some((p) => p.path === OLD) && b.passages.some((p) => p.path === NEW && p.chunkIndex === 2), names(b))

  console.log('\n## Older edition only when the latest has no provision, then labelled Superseded')
  const o = await inOrg('trijya', () => ans.retrieve('bylaws', 'setback for 1200 sq m commercial plot', 8, { state: 'Uttarakhand' }))
  const op = o.passages.find((p) => p.path === OLD)
  check('1200 sq m (only the 2011 table has the row): the 2011 row is given, marked superseded by the 2025 edition',
    op?.superseded === true && op.supersededBy === 'MDDA Building Bye-laws 2025.pdf' && o.allMatched, `${names(o)} ${op?.values ?? ''}`)
  // The 2025 table still comes first: it may be read for what it does say (here: no row past 1000 sq m),
  // and a row the matcher cannot tie to the question is never dropped in favour of an older one.
  check('  the passages of the 2025 edition come before the 2011 row', o.passages[0]?.path === NEW && o.passages.findIndex((p) => p.path === OLD) > 0, names(o))
  const oPrompt = String(ans.buildAnswerMessages(o, 'setback for 1200 sq m commercial plot', [], 'Forge')[0]!.content)
  check('  the model is told it is SUPERSEDED and how to treat that', oPrompt.includes('[SUPERSEDED by MDDA Building Bye-laws 2025.pdf: an older version, not in force') && /A passage marked SUPERSEDED/.test(oPrompt))

  console.log('\n## History asked: both editions, newest first')
  const h = await inOrg('trijya', () => ans.retrieve('bylaws', 'compare the old bylaws: setback for 500 sq m commercial plot', 8, { state: 'Uttarakhand' }))
  const iNew = h.passages.findIndex((p) => p.path === NEW), iOld = h.passages.findIndex((p) => p.path === OLD)
  check('"compare the old bylaws": both are given, the 2025 row before the 2011 row (which scores higher)', iNew >= 0 && iOld > iNew, names(h))

  console.log('\n## Amendments: the G.O. before the regulation it amends, in the plain path too')
  const z = await inOrg('trijya', () => ans.retrieve('bylaws', 'zoning height limit near the airport', 8, { state: 'Uttarakhand' }))
  const iz = z.passages.findIndex((p) => p.path === ZONING), ig = z.passages.findIndex((p) => p.path === ZONING_GO)
  check('the 2023 G.O. comes before the 2016 zoning regulations it amends (which score higher)', ig >= 0 && iz > ig, names(z))
  const zPrompt = String(ans.buildAnswerMessages(z, 'zoning height limit near the airport', [], 'Forge')[0]!.content)
  check('  the amended document is labelled with what amends it; the G.O. date is marked estimated',
    zPrompt.includes('[AMENDED by GO zoning amendment 2023.pdf') && zPrompt.includes('(dated 15 Mar 2023, estimated from the file name)'))

  console.log('\n## No registry fields in the index (production before the sync): search as before')
  const plain = await inOrg('plain-org', () => ans.retrieve('bylaws', Q, 8, { state: 'Uttarakhand' }))
  check('the 2011 edition is still searched (old behaviour, years from names)', plain.passages.some((p) => p.path === OLD) && plain.passages.some((p) => p.path === NEW), names(plain))
  check('  and the passages carry the year from the name, no registry status', plain.passages.every((p) => p.docDate === undefined && p.superseded === undefined) && plain.passages.find((p) => p.path === NEW)?.year === 2025)

  console.log('\n## The answer: figures verified in code, document and date in the first line')
  const nNew = r.passages.findIndex((p) => p.path === NEW && /7\.5/.test(p.values ?? p.matchedRow ?? '')) + 1
  const run = async (rr: typeof r, q: string) => {
    let shown = ''
    llmCalls.length = 0
    const out = await inOrg('trijya', () => ans.answerNeverNotFound({ first: rr, second: ans.widerRetrieval(rr), question: q, history: [], orgName: 'Forge', emit: (d) => { shown += d } }))
    return { out, shown, roles: llmCalls.map((c) => c.role).join(',') }
  }
  llm.draft = `**The answer**\nThe front setback is 7.5 m [${nNew}].`
  llm.verify = [
    '**The answer**',
    `For a 500 sq m commercial plot the front setback is 7.5 m [${nNew}]. The rear setback is 4.5 m [${nNew}].`,
    `- Side-1: 3.0 m [${nNew}].`,
    `- Side-2: 2.0 m [${nNew}].`,
  ].join('\n')
  const a = await run(r, Q)
  const lines = a.shown.split('\n')
  check('first line: document and date, from code', lines[0] === `**Source:** MDDA Building Bye-laws 2025.pdf, dated 01 Apr 2025 — latest version in the library [${nNew}]`, lines[0])
  check('a figure in no cited passage (rear 4.5 m) is never shown; its sentence says so', !a.shown.includes('4.5') && a.shown.includes('The rear setback is') === false && a.shown.includes('Figure not found in the cited document.'), a.shown)
  check('"Side-2: 2.0 m" is not let through by the label "Side-2" in the passage', !a.shown.includes('2.0 m') && a.shown.includes('- Side-2: figure not found in the cited document.'), a.shown)
  check('the verified figures stay: 500 sq m (the question), 7.5 m and Side-1 3.0 m', a.shown.includes('For a 500 sq m commercial plot the front setback is 7.5 m') && a.shown.includes('- Side-1: 3.0 m'))
  check('the stored text is what was shown', a.out.text === a.shown)

  // D3: the cross-check says the passages do not answer, but the draft's figure is in its passage.
  llm.draft = `**The answer**\nThe front setback is 7.5 m [${nNew}].`
  llm.verify = 'NOT_IN_DOCUMENTS'
  const d3 = await run(r, Q)
  check('D3: a draft whose every figure is in its cited passage is kept when the check says "not in the documents"',
    d3.roles === 'draft,verify' && d3.shown.endsWith(llm.draft) && d3.shown.startsWith('**Source:** MDDA Building Bye-laws 2025.pdf') && !d3.out.notFound, `${d3.roles} | ${d3.shown}`)
  llm.draft = `**The answer**\nThe front setback is 6.0 m [${nNew}].`
  const d3b = await run(r, Q)
  check('  but a draft with a figure not in its passage (the 2011 6.0 m) is not: "not found" instead', d3b.out.notFound === true && !d3b.shown.includes('6.0'), `${d3b.roles} | ${d3b.shown.slice(0, 80)}`)

  // The draft refuses ("compare 2011 and now": one part missing) though the search matched every part:
  // the cross-check gets a second reading and its answer, verified, is shown.
  llm.draft = 'NOT_IN_DOCUMENTS'
  llm.verify = `**The answer**\nThe current front setback is 7.5 m [${nNew}]. No passage gives the earlier figure.`
  const re = await run(r, Q)
  check('a refused draft with matched passages gets the cross-check, whose verified answer is shown',
    re.roles === 'draft,verify' && re.shown.includes('7.5 m') && re.shown.startsWith('**Source:** MDDA Building Bye-laws 2025.pdf') && !re.out.notFound, `${re.roles} | ${re.shown.slice(0, 120)}`)
  // A checked answer citing nothing would lose every figure: "not found" instead of a page of "Figure not found".
  llm.verify = '**The answer**\nThe front setback is 7.5 m. The rear setback is 3.0 m.'
  const nc = await run(r, Q)
  check('  a checked answer none of whose figures survives verification is not shown', nc.out.notFound === true && !nc.shown.includes('Figure not found'), `${nc.roles} | ${nc.shown.slice(0, 120)}`)

  // An answer from the superseded edition (no current row) says so in its first line.
  const no = o.passages.findIndex((p) => p.path === OLD) + 1
  llm.draft = `**The answer**\nThe 2011 bylaws give a front setback of 9.0 m [${no}].`
  llm.verify = llm.draft
  const s = await run(o, 'setback for 1200 sq m commercial plot')
  check('an answer from the older edition is marked Superseded in its first line',
    s.shown.split('\n')[0] === `**Source:** MDDA Building Bye-laws 2011.pdf, dated 12 Apr 2011 — Superseded by MDDA Building Bye-laws 2025.pdf [${no}]`, s.shown.split('\n')[0])

  // Hindi question: Hindi source line and Hindi note.
  llm.verify = `**उत्तर**\nसामने का सेटबैक 7.5 मीटर है [${nNew}]। पीछे का सेटबैक 5.5 मीटर है [${nNew}]।`
  llm.draft = llm.verify
  const hi = await run(r, '500 वर्ग मीटर व्यावसायिक भूखंड के लिए सेट बैक')
  check('Hindi: स्रोत line with the Hindi date; unfound 5.5 replaced with the Hindi note',
    hi.shown.startsWith('**स्रोत:** MDDA Building Bye-laws 2025.pdf, दिनांक 01 अप्रैल 2025') && !hi.shown.includes('5.5') && hi.shown.includes('आंकड़ा उद्धृत दस्तावेज़ में नहीं मिला'), hi.shown)

  server.close()
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exitCode = fail ? 1 : 0
}
main().catch((e) => { console.error('HARNESS CRASHED:', e); server.close(); process.exit(1) })

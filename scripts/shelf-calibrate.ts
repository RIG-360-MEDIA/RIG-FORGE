// Calibrate the approved-answer shelf matcher (lib/shelf/match.ts) on the gold questions.
// Each gold item is approved as its own entry; every other question in the same state is
// asked. An exact hit between items with different expected values = a wrong answer served.
// Usage: node --env-file=.env.local --import tsx scripts/shelf-calibrate.ts <gold.jsonl> <report.json>
// Result 9 Dec 2026 (695 gold questions, bge-small): exact wrong 0; related shown 111, 9 same-answer.
import { readFileSync, writeFileSync } from 'node:fs'
import { bestMatch, type ShelfCandidate } from '@/lib/shelf/match'
import { embedTexts, isEmbeddingConfigured } from '@/lib/rag/embeddings'

interface Gold { id: string; question: string; language: string; case?: { state?: string; parameter?: string }; expected?: { value?: unknown } }
const rows: Gold[] = readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const key = (g: Gold) => `${g.case?.state ?? ''}|${g.case?.parameter ?? ''}|${JSON.stringify(g.expected?.value ?? null)}`

async function main() {
  let vecs: number[][] | null = null
  if (isEmbeddingConfigured()) {
    try {
      vecs = []
      for (let i = 0; i < rows.length; i += 32) vecs.push(...(await embedTexts(rows.slice(i, i + 32).map((r) => r.question))))
    } catch (e) { console.log('embedding failed, wording only:', (e as Error).message); vecs = null }
  }
  console.log('gold questions:', rows.length, 'embedded:', !!vecs)
  const grid = [{ lexicalOnly: 0.6, minCosine: 0.88, lexicalWithCosine: 0.4 }]
  const report: Record<string, unknown>[] = []
  for (const t of grid) {
    let wrong = 0, right = 0, samePairs = 0, related = 0, relatedSame = 0
    const wrongEx: string[] = []
    for (let i = 0; i < rows.length; i++) {
      const asked = rows[i]
      const st = asked.case?.state ?? null
      const cands: ShelfCandidate[] = rows.map((r, j) => ({ id: String(j), question: r.question, aliases: [], state: r.case?.state ?? null, embedding: vecs ? vecs[j] : null }))
        .filter((c) => c.id !== String(i))
      samePairs += cands.filter((c) => key(rows[Number(c.id)]) === key(asked)).length
      const m = bestMatch(asked.question, { state: st, area: st ? null : 'central' }, cands, vecs ? vecs[i] : null, t)
      if (!m) continue
      const other = rows[Number(m.id)]
      if (m.kind === 'related') { related++; if (key(other) === key(asked)) relatedSame++; continue }
      if (key(other) === key(asked)) right++
      else { wrong++; if (wrongEx.length < 8) wrongEx.push(`${asked.id} <- ${other.id} (lex ${m.lexical.toFixed(2)} cos ${m.cosine?.toFixed(3) ?? '-'})`) }
    }
    report.push({ thresholds: t, wrongServes: wrong, rightServes: right, possibleRight: samePairs, wrongEx })
    console.log(JSON.stringify(t), 'related shown', related, 'related same-answer', relatedSame, 'EXACT wrong', wrong, 'right', right, 'of possible', samePairs)
    for (const w of wrongEx) console.log('   WRONG', w)
  }
  // Number gate effect: how many pairs differ only by numbers?
  writeFileSync(process.argv[3], JSON.stringify(report, null, 2))
}
main().catch((e) => { console.error('FAILED', e); process.exit(1) })

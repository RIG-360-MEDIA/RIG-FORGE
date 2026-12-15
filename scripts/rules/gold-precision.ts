/**
 * Rules-first precision and coverage on the gold set (gap D1, RC8), offline:
 * no model, no database. For each numeric gold item, the rules path runs as
 * production would (question -> lookup plan -> findRule over the verified
 * rows) and its figures are compared with the gold value.
 *
 *   tsx scripts/rules/gold-precision.ts --gold <gold.jsonl> --rules a.jsonl,b.jsonl
 *       [--scope document|state] [--registry registry.json] [--out report.jsonl]
 *
 * --scope document (default): rows of the gold item's own source document
 *   only: extraction precision.
 * --scope state: rows of every in-force document of the item's state (needs
 *   --registry: [{id, fileName, status, jurisdictionState}]), as production.
 * The gold file is read only.
 */
import fs from 'node:fs'

import { analyzeQuery } from '@/lib/rag/query-match'
import { answerFromRows } from '@/lib/rules/answer-rule'
import { candidateToRow, type Candidate } from '@/lib/rules/candidates'
import type { RuleParameter, RuleRow } from '@/lib/rules/find-rule'
import { ruleLookupPlan } from '@/lib/rules/question'

const argv = process.argv.slice(2)
const opt = (n: string, d?: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)

interface Gold {
  id: string
  type: string
  category: string
  question: string
  case: { state?: string | null; parameter?: string }
  expected: { value: string | number }
  source: { file?: string; page?: number }
}

const readJsonl = <T>(p: string): T[] => fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as T)
const nums = (s: string): number[] => [...String(s).replace(/(\d),(?=\d)/g, '$1').matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))

function main(): void {
  const gold = readJsonl<Gold>(opt('gold')!).filter((g) => g.type === 'numeric')
  const cands = (opt('rules') ?? '').split(',').filter(Boolean).flatMap((p) => readJsonl<Candidate>(p))
  const rows = cands.filter((c) => c.verified).map(candidateToRow)
  const scope = opt('scope', 'document')
  const registry: Array<{ id: string; fileName: string; status: string; jurisdictionState: string | null }> =
    opt('registry') ? JSON.parse(fs.readFileSync(opt('registry')!, 'utf8')) : []
  const inForce = new Set(registry.filter((d) => d.status === 'notified').map((d) => d.id))
  const stateOf = new Map(registry.map((d) => [d.id, d.jurisdictionState]))
  const docsWithRows = new Set(rows.map((r) => r.documentName))

  let attempted = 0, answered = 0, correct = 0
  const report: unknown[] = []
  for (const g of gold) {
    const pool = scope === 'document'
      ? rows.filter((r) => r.documentName === g.source.file)
      : rows.filter((r) => inForce.has(r.documentId) && stateOf.get(r.documentId) === g.case.state)
    if (scope === 'document' && !docsWithRows.has(g.source.file ?? '')) continue
    if (scope === 'state' && !pool.length) continue
    attempted++
    const plan = ruleLookupPlan(g.question, analyzeQuery(g.question))
    if (!plan) {
      report.push({ id: g.id, outcome: 'not_a_lookup' })
      continue
    }
    const by = new Map<RuleParameter, RuleRow[]>()
    for (const r of pool) by.set(r.parameter, [...(by.get(r.parameter) ?? []), r])
    const a = answerFromRows(by, plan)
    if (a.kind !== 'answer') {
      report.push({ id: g.id, outcome: 'no_rule', reason: a.reason })
      continue
    }
    answered++
    const expected = nums(String(g.expected.value))
    const got = a.rows.map((r) => r.value)
    const ok = got.every((v) => v !== null && expected.some((e) => Math.abs(e - v) < 1e-9))
    if (ok) correct++
    report.push({ id: g.id, outcome: ok ? 'correct' : 'WRONG', question: g.question, expected: g.expected.value, got, rows: a.rows.map((r) => ({ id: r.id, page: r.page, subUse: r.subUse, text: r.originalText })) })
  }
  const out = opt('out')
  if (out) fs.writeFileSync(out, report.map((r) => JSON.stringify(r)).join('\n') + '\n')
  for (const r of report as Array<{ outcome: string }>) if (r.outcome === 'WRONG' || r.outcome === 'correct') console.log(JSON.stringify(r).slice(0, 400))
  console.log(JSON.stringify({ scope, rows: rows.length, goldNumeric: gold.length, attempted, answered, correct, precision: answered ? correct / answered : null, coverage: attempted ? answered / attempted : null }))
}

main()

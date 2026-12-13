/** Score oracle results with the repo scorer (eval-compare outcome()); items needing a judge are exported. */
import fs from 'node:fs'
import { outcome } from '../eval-compare'
import { scoreNumeric } from '../../lib/eval/scorers'
const OUT = 'D:/dev/_output/rig-forge/2026-12-13/diagnosis/oracle/'
const T = 'D:/dev/_output/rig-forge/2026-12-09/testset/'
const jl = (f: string) => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
const gold = new Map<string, any>(jl(T + 'accepted/gold.jsonl').map((g) => [g.id, g]))
for (const n of jl(T + 'gold-numbers/numbers.jsonl')) { const g = gold.get(n.id); if (g?.expected && !g.expected.numbers) g.expected.numbers = n.numbers }
const ABSTAIN_TEXT = 'I could not find this in the documents.'
const ctxs = JSON.parse(fs.readFileSync(OUT + 'contexts.json', 'utf8'))
const ids: string[] = ctxs.map((c: any) => c.id)
const prompts = new Map<string, any>(jl(OUT + 'prompts.jsonl').map((p) => [`${p.id}|${p.ctx}`, p]))
const judge = new Map<string, any>()
if (fs.existsSync(OUT + 'judge-verdicts.jsonl')) for (const j of jl(OUT + 'judge-verdicts.jsonl')) judge.set(j.key, j)
const rows: any[] = []
const need: any[] = []
for (const m of ['m1', 'g', 'm2']) {
  const res = new Map<string, any>()
  if (fs.existsSync(OUT + `results-${m}.jsonl`)) for (const r of jl(OUT + `results-${m}.jsonl`)) if (!r.error) res.set(`${r.id}|${r.ctx}`, r)
  for (const id of ids) for (const ctx of ['o1', 'o2', 'o3']) {
    const p = prompts.get(`${id}|${ctx}`)
    const it = gold.get(id)
    const key = `${m}|${id}|${ctx}`
    let answer: string | null = null; let status = 'ok'
    if (p?.empty) { if (m !== 'm1') continue; answer = ABSTAIN_TEXT; status = 'no_context' }
    else { const r = res.get(`${id}|${ctx}`); if (!r) continue; answer = String(r.answer ?? '').replace(/【/g, '[').replace(/】/g, ']').trim(); if (answer.startsWith('NOT_IN_DOCUMENTS') || !answer) { answer = ABSTAIN_TEXT; status = 'refused' } }
    const jv = judge.get(key)
    const o = outcome({ id, type: it.type, category: it.category, expected: it.expected, expected_behaviour: it.expected_behaviour }, { id, answer }, jv?.verdict)
    let nv: string | null = null
    if (it.type === 'numeric' && it.expected?.value && status === 'ok') nv = scoreNumeric(answer, { value: it.expected.value, unit: it.expected.unit ?? 'none', numbers: it.expected.numbers } as any).verdict
    const audit = nv === 'fatal_wrong_unit' || nv === 'partial'
    const cut = p && !p.empty ? p.fitN < p.shown : false
    rows.push({ key, model: m, ctx, id, type: it.type, category: it.category, difficulty: it.difficulty?.level, behaviour: it.expected_behaviour ?? null, outcome: o, scorerVerdict: nv, auditVerdict: audit ? (jv?.verdict ?? null) : null, status, cut, answer, judgeReason: jv?.reason ?? null })
    if (audit && !jv) need.push({ key, id, question: it.question, goldAnswer: it.expected?.answer, goldValue: it.expected?.value, behaviour: 'answer', type: it.type, quotes: (it.evidence ?? []).map((e: any) => e.quote).slice(0, 2), answer, autoOutcome: o + ' (scorer ' + nv + ')' })
    else if (o === 'unscored' || (o === 'wrong' && !jv && status === 'ok' && (it.expected_behaviour === 'clarify' || (it.type === 'numeric' && it.expected?.value && scoreNumeric(answer, { value: it.expected.value, unit: it.expected.unit ?? 'none', numbers: it.expected.numbers } as any).verdict === 'missing')))) need.push({ key, id, question: it.question, goldAnswer: it.expected?.answer, goldValue: it.expected?.value, behaviour: it.expected_behaviour ?? 'answer', type: it.type, missing: it.missing, quotes: (it.evidence ?? []).map((e: any) => e.quote).slice(0, 2), answer, autoOutcome: o })
  }
}
fs.writeFileSync(OUT + 'scored.jsonl', rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
fs.writeFileSync(OUT + 'judge-needed.jsonl', need.map((r) => JSON.stringify(r)).join('\n') + '\n')
const c: Record<string, number> = {}
for (const r of rows) c[r.outcome] = (c[r.outcome] ?? 0) + 1
console.log(rows.length, c, 'judge needed', need.length)

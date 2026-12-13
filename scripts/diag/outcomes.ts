/** Per-id judged outcomes of the 9 Dec runs (A old, B new), scored exactly as scripts/eval-compare.ts does. */
import fs from 'node:fs'
import { outcome, type Item } from '../eval-compare'
const TS = 'D:/dev/_output/rig-forge/2026-12-09/testset'
const jl = (f: string) => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
const items = new Map<string, Item>()
for (const f of [`${TS}/accepted/gold.jsonl`, `${TS}/accepted/variants.jsonl`]) for (const it of jl(f)) items.set(it.id, it)
const judge = new Map<string, string>()
for (const j of jl(`${TS}/judge-20261209/judge.jsonl`)) judge.set(`${j.run}:${j.id}`, j.verdict)
const files: Record<string, string> = { a: 'D:/dev/rig/RIG-FORGE/eval/reports/2026-12-09T05-55-31.rows.jsonl', b: 'D:/dev/rig/RIG-FORGE/.claude/worktrees/rag-correctness-2f58fd/eval/reports/2026-12-09T08-25-31.rows.jsonl' }
const out: Record<string, Record<string, unknown>> = {}
for (const run of ['a', 'b']) {
  for (const r of jl(files[run]!)) {
    const it = items.get(r.id)
    if (!it) continue
    const o = (out[r.id] ??= {})
    if (`${run}Outcome` in o) continue
    o[`${run}Outcome`] = outcome(it, r, judge.get(`${run}:${r.id}`))
    o[`${run}Judged`] = judge.get(`${run}:${r.id}`) ?? null
    o[`${run}Rank`] = r.rank ?? null
    o[`${run}Provider`] = r.provider ?? null
    o[`${run}Answer`] = typeof r.answer === 'string' ? r.answer : null
    o[`${run}AnswerFrom`] = r.answerFrom ?? null
  }
}
fs.writeFileSync(process.argv[2]!, JSON.stringify(out))
console.log(Object.keys(out).length)

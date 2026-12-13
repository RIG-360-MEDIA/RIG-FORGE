import fs from 'node:fs'
import { outcome } from '../eval-compare'
const T = 'D:/dev/_output/rig-forge/2026-12-09/testset/'
const jl = (f: string) => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
const gold = new Map<string, any>(jl(T + 'accepted/gold.jsonl').map((g) => [g.id, g]))
for (const n of jl(T + 'gold-numbers/numbers.jsonl')) { const g = gold.get(n.id); if (g?.expected && !g.expected.numbers) g.expected.numbers = n.numbers }
const key = new Map<string, any>(jl(T + 'judge-20261209/key.jsonl').map((k) => [`${k.run}:${k.id}`, k.key]))
const ver = new Map<string, string>(jl(T + 'judge-20261209/verdicts.jsonl').map((v) => [v.key, v.verdict]))
const out: Record<string, string> = {}
const seen = new Set<string>()
for (const r of jl('D:/dev/rig/RIG-FORGE/.claude/worktrees/rag-correctness-2f58fd/eval/reports/2026-12-09T08-25-31.rows.jsonl')) {
  if (seen.has(r.id) || !gold.has(r.id) || r.id.includes('--')) continue
  seen.add(r.id)
  const g = gold.get(r.id)
  out[r.id] = outcome({ id: r.id, type: g.type, category: g.category, expected: g.expected, expected_behaviour: g.expected_behaviour }, r, ver.get(key.get(`b:${r.id}`) ?? ''))
}
fs.writeFileSync('D:/dev/_output/rig-forge/2026-12-13/diagnosis/oracle/sys-outcomes.json', JSON.stringify(out))
const c: Record<string, number> = {}
for (const v of Object.values(out)) c[v] = (c[v] ?? 0) + 1
console.log(Object.keys(out).length, c)

import fs from 'node:fs'
import { scoreNumeric } from '../../lib/eval/scorers'
const OUT = 'D:/dev/_output/rig-forge/2026-12-13/diagnosis/oracle/'
const jl = (f: string) => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
const gold = new Map<string, any>(jl('D:/dev/_output/rig-forge/2026-12-09/testset/accepted/gold.jsonl').map((g) => [g.id, g]))
for (const n of jl('D:/dev/_output/rig-forge/2026-12-09/testset/gold-numbers/numbers.jsonl')) { const g = gold.get(n.id); if (g?.expected && !g.expected.numbers) g.expected.numbers = n.numbers }
for (const id of process.argv.slice(2)) {
  const r = jl(OUT + 'scored.jsonl').find((x) => x.id === id && x.model === 'm1' && x.ctx === 'o1')
  const g = gold.get(id)
  console.log(id, JSON.stringify(g.expected), JSON.stringify(scoreNumeric(r.answer, { value: g.expected.value, unit: g.expected.unit ?? 'none', numbers: g.expected.numbers } as any)))
  console.log(r.answer.slice(0, 500).replace(/\n/g, ' '))
}

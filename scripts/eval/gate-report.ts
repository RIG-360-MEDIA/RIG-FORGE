/**
 * Gate report from a run's per-item rows (plan file 05 section 2.1; 10
 * ST0.05.05 "publishes the gate report"; CV-06):
 *
 *   npx tsx scripts/eval/gate-report.ts --spec eval/gates/<gate>.json --rows candidate.rows.jsonl \
 *     [--baseline baseline.rows.jsonl] --out <dir or file.md>
 *
 * Writes <out>.md and <out>.json: per criterion PASS / BLOCK with the value,
 * CI, numerator / denominator, b / c and p (Holm where named), the spec's run
 * manifest plus the SHA-256 of each rows file; slice cells only with n >= 30.
 * No item text or ids leave in the report. Exit 0 PASS, 2 BLOCK, 1 error.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { buildGateReport, renderGateReport, type GateSpec, type Row } from '../../lib/eval/gate-report'

const argv = process.argv.slice(2)
const opt = (name: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined)

function readRows(file: string): { rows: Row[]; sha: string } {
  const raw = fs.readFileSync(file)
  const rows = raw.toString('utf8').split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l) as Row } catch { throw new Error(`${path.basename(file)} line ${i + 1}: not JSON`) }
  })
  return { rows, sha: createHash('sha256').update(raw).digest('hex') }
}

function main(): number {
  const specFile = opt('spec'), rowsFile = opt('rows'), out = opt('out')
  if (!specFile || !rowsFile || !out) throw new Error('usage: gate-report.ts --spec <json> --rows <jsonl> [--baseline <jsonl>] --out <path>')
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8')) as GateSpec
  const cand = readRows(rowsFile)
  const baseFile = opt('baseline')
  const base = baseFile ? readRows(baseFile) : null
  const report = buildGateReport(spec, cand.rows, base?.rows ?? [], {
    candidate_rows_sha256: cand.sha, ...(base ? { baseline_rows_sha256: base.sha } : {}),
  })
  const stem = /\.md$/i.test(out) ? out.replace(/\.md$/i, '') : path.join(out, `gate-report-${spec.gate.replace(/[^\w.-]+/g, '_')}`)
  fs.mkdirSync(path.dirname(path.resolve(stem)), { recursive: true })
  fs.writeFileSync(`${stem}.md`, renderGateReport(report))
  fs.writeFileSync(`${stem}.json`, JSON.stringify(report, null, 2))
  console.log(`gate ${spec.gate}: ${report.verdict} (${report.criteria.filter((c) => c.result === 'BLOCK').length} BLOCK of ${report.criteria.length}) -> ${stem}.md`)
  return report.verdict === 'PASS' ? 0 : 2
}

try {
  process.exitCode = main()
} catch (e) {
  console.error(`gate-report: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
}

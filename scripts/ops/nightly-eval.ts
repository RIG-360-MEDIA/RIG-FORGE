/**
 * Nightly retrieval-only runner (plan ST0.11.01, ST7.01.01; K27).
 *
 * Runs H-RET (no LLM) on BY-DEV, BY-VAL and NAS-DEV only, writes
 * <out>/report.md, <out>/run.manifest.json and appends rows to series.csv
 * next to the dated folders. Holdout manifests are a hard error (splits.ts).
 * Drift: BY-DEV / BY-VAL primary metric down > 2 points vs the 7-night median
 * -> AL-11; any split FAILED -> AL-12. Started by nightly-eval.sh, which holds
 * the single-instance lock and the CI-busy / build-lock guards.
 *
 *   npx tsx scripts/ops/nightly-eval.ts --out ~/forge-ops/nightly/2026-12-16 \
 *     [--config scripts/ops/nightly.config.json] [--date 2026-12-16] [--guard-log FILE]
 *
 * Config placeholders: {gold} = $NIGHTLY_GOLD_DIR, {manifest}, {items}, {out}, {split}.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { writeAlertFile } from './lib/alert-file'
import { evaluateDrift, type DriftVerdict, type ExplainRow } from './nightly/drift-rule'
import { HoldoutRefused, loadSplit } from './nightly/splits'
import { failedRow, parseSeries, rowsForResult, SERIES_HEADER, toCsvLines, type HarnessResult, type RunContext, type SeriesRow } from './nightly/series'

interface Config {
  primaryMetric: string
  driftSplits: string[]
  splits: Array<{ split: string; manifest: string }>
  harness: { cmd: string[]; timeoutMin: number }
}

const argv = process.argv.slice(2)
const opt = (name: string, dflt?: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : dflt)
const repo = path.resolve(__dirname, '..', '..')
const date = opt('date', new Date().toISOString().slice(0, 10))!
const out = path.resolve(opt('out') ?? path.join(process.env.NIGHTLY_DIR ?? 'nightly', date))
const config = JSON.parse(fs.readFileSync(opt('config', path.join(repo, 'scripts/ops/nightly.config.json'))!, 'utf8')) as Config
const seriesPath = path.join(path.dirname(out), 'series.csv')

function fill(s: string, vars: Record<string, string>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`)
}

function git(args: string[]): string {
  try { return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim() } catch { return '' }
}

function codeTreeHash(): string {
  const script = path.join(repo, 'scripts/ops/code-tree-hash.mjs')
  if (!fs.existsSync(script)) return ''
  try { return execFileSync(process.execPath, [script], { cwd: repo, encoding: 'utf8' }).trim().split(/\s+/)[0] ?? '' } catch { return '' }
}

function runSplit(ctx: RunContext, manifestPath: string): { rows: SeriesRow[]; note: string } {
  let loaded
  try {
    loaded = loadSplit(manifestPath)
  } catch (e) {
    if (e instanceof HoldoutRefused) throw e
    return { rows: [failedRow(ctx, `manifest: ${(e as Error).message}`)], note: '' }
  }
  const resultFile = path.join(out, `${ctx.split}.hret.json`)
  fs.rmSync(resultFile, { force: true })
  const vars = { gold: process.env.NIGHTLY_GOLD_DIR ?? '', manifest: manifestPath, items: loaded.itemsPath, out: resultFile, split: ctx.split }
  const [cmd, ...args] = config.harness.cmd.map((c) => fill(c, vars))
  const t0 = Date.now()
  const r = spawnSync(cmd!, args, { cwd: repo, encoding: 'utf8', timeout: config.harness.timeoutMin * 60_000, shell: process.platform === 'win32' })
  const secs = Math.round((Date.now() - t0) / 1000)
  if (r.status !== 0) return { rows: [failedRow(ctx, `harness exit ${r.status ?? r.signal}: ${(r.stderr || '').slice(-200).replace(/\s+/g, ' ')}`)], note: `${secs}s` }
  let result: HarnessResult | null = null
  try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')) as HarnessResult } catch { result = null }
  return { rows: rowsForResult(ctx, loaded.manifest.items, result), note: `${secs}s, manifest ${loaded.manifest.sha256.slice(0, 12)}` }
}

function main(): number {
  fs.mkdirSync(out, { recursive: true })
  const history = fs.existsSync(seriesPath) ? parseSeries(fs.readFileSync(seriesPath, 'utf8')) : []
  const base = { date, codeSha: git(['rev-parse', 'HEAD']), codeTreeHash: codeTreeHash(), configHash: process.env.NIGHTLY_CONFIG_HASH ?? '' }
  const rows: SeriesRow[] = []
  const notes: string[] = []
  for (const s of config.splits) {
    const manifest = fill(s.manifest, { gold: process.env.NIGHTLY_GOLD_DIR ?? '' })
    const { rows: got, note } = runSplit({ ...base, split: s.split }, manifest)
    rows.push(...got)
    notes.push(`${s.split}: ${got[0]!.status}${note ? ` (${note})` : ''}${got[0]!.reason ? ` - ${got[0]!.reason}` : ''}`)
  }

  // ST7.01.05: EXPLAIN rows (ledger export) and last gate values, when provided.
  const readJson = <T,>(file: string | undefined, dflt: T): T => (file && fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as T) : dflt)
  const explains = readJson<ExplainRow[]>(process.env.NIGHTLY_EXPLAIN_FILE, [])
  const gates = readJson<Record<string, Record<string, number>>>(process.env.NIGHTLY_GATE_FILE, {})
  const drift: DriftVerdict[] = rows
    .filter((r) => r.status === 'OK' && r.metric === config.primaryMetric && config.driftSplits.includes(r.split))
    .map((r) => evaluateDrift({ history, today: r, gateValue: gates[r.split]?.[r.metric] ?? null, explains }))
  const drops = drift.filter((d) => d.status === 'OPEN' || d.status === 'REGRESSION')
  const failed = rows.filter((r) => r.status === 'FAILED')

  if (!fs.existsSync(seriesPath)) fs.writeFileSync(seriesPath, SERIES_HEADER.join(',') + '\n')
  fs.appendFileSync(seriesPath, toCsvLines(rows).join('\n') + '\n')
  fs.writeFileSync(path.join(out, 'run.manifest.json'), JSON.stringify({ ...base, splits: config.splits, harness: config.harness.cmd, rows: rows.length }, null, 2))

  const guardLog = opt('guard-log')
  const guardLines = guardLog && fs.existsSync(guardLog) ? fs.readFileSync(guardLog, 'utf8').trim().split('\n') : []
  const pct = (v: number | null) => (v === null ? '-' : v.toFixed(1))
  const md = [
    `# Nightly retrieval run ${date}`, '',
    `Code ${base.codeSha.slice(0, 12) || '?'}; code_tree_hash ${base.codeTreeHash.slice(0, 12) || 'n/a'}; config_hash ${base.configHash.slice(0, 12) || 'n/a'}. Splits: BY-DEV, BY-VAL, NAS-DEV only (no holdout).`, '',
    '| split | status | collection | metric | value | 95% CI | n | excluded | note |', '|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.split} | ${r.status} | ${r.collection || '-'} | ${r.metric || '-'} | ${pct(r.value)} | ${r.low === null ? '-' : `${pct(r.low)}-${pct(r.high)}`} | ${r.n} | ${r.excluded} | ${r.reason || ''} |`),
    '', '## Drift (primary metric vs 7-night median and last gate; alert when down > 2 points, n >= 100, unexplained)', '',
    ...(drift.length ? drift.map((d) => `- ${d.split} ${d.metric}: ${pct(d.value)}; vs median ${d.vsMedian === null ? 'n/a' : d.vsMedian.toFixed(2)}; vs gate ${d.vsGate === null ? 'n/a' : d.vsGate.toFixed(2)}: **${d.status}**${d.explainedBy ? ` (${d.explainedBy})` : ''}${d.note ? ` - ${d.note}` : ''}`) : ['- no OK rows for the primary metric']),
    '', '## Run notes', '', ...notes.map((n) => `- ${n}`),
    '', '## Guard log', '', ...(guardLines.length ? guardLines.map((l) => `    ${l}`) : ['    (none)']), '',
  ].join('\n')
  fs.writeFileSync(path.join(out, 'report.md'), md)

  if (process.env.NIGHTLY_ALERTS !== '0') {
    writeAlertFile({ id: 'AL-11', ok: !drops.length, severity: 'warn', maxAgeH: 50, msg: drops.length ? `quality drift: ${drops.map((d) => `${d.split} ${d.metric} ${pct(d.value)} (${d.status}: vs median ${d.vsMedian ?? 'n/a'}, vs gate ${d.vsGate ?? 'n/a'})`).join('; ')} (RB-10)` : 'nightly drift: no drop > 2 points' })
    writeAlertFile({ id: 'AL-12', ok: !failed.length, severity: 'warn', maxAgeH: 50, msg: failed.length ? `nightly run FAILED for ${failed.map((r) => `${r.split} (${r.reason})`).join('; ')} (RB-11)` : 'nightly run ok' })
  }
  console.log(`nightly ${date}: ${rows.length} rows, ${failed.length} failed, ${drops.length} drops -> ${out}`)
  return failed.length ? 1 : 0
}

try {
  process.exitCode = main()
} catch (e) {
  console.error(`nightly refused: ${(e as Error).message}`)
  process.exitCode = e instanceof HoldoutRefused ? 3 : 1
}

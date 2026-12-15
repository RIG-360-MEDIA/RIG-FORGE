/**
 * Registry replay CLI (plan ST0.11.05; M-OPS-12, TH-31, AL-28). Read-only role,
 * measurement host (D-05), no holdout. Runs after the nightly retrieval run:
 *
 *   npx tsx scripts/ops/registry-replay.ts --out ~/forge-ops/nightly/<date> \
 *     --items candidates.jsonl [--snapshot-file registry.json]
 *
 * 1. Snapshots the registry fields inside data_hash (state, edition, status,
 *    approval) to <out>/registry-snapshot.json and compares them with the
 *    newest earlier night's snapshot. No change -> no run.
 * 2. Covering items: --items lines {id, split, state, goldDocIds, lastRetrieved}
 *    (BY-DEV and BY-VAL only). "Before" = the items in the last night's
 *    <split>.hret.json; "after" = the harness re-run on the covering items
 *    against the current registry (nightly.config.json harness cmd + --ids FILE).
 * 3. Writes registry-replay.json / .md; a failure fires AL-28.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { writeAlertFile } from './lib/alert-file'
import { flags, readJsonl, writeFileAtomic } from './lib/cli'
import { openReadOnly } from './lib/readonly-db'
import type { HarnessResult } from './nightly/series'
import { changedRows, coveringItems, evaluateRegistryReplay, type CandidateItem, type ItemRun, type RegistryRow } from './registry/replay'

const f = flags()
const repo = path.resolve(__dirname, '..', '..')
const out = path.resolve(f.need('out'))
const root = path.dirname(out)
const date = path.basename(out)

async function snapshot(): Promise<RegistryRow[]> {
  const file = f.opt('snapshot-file')
  if (file) return JSON.parse(fs.readFileSync(file, 'utf8')) as RegistryRow[]
  const db = await openReadOnly()
  try {
    return await db.$queryRawUnsafe<RegistryRow[]>(
      `SELECT "id", "jurisdictionState",
              concat_ws('|', "effectiveFrom"::text, "year"::text, "supersedesId", "familyId") AS edition,
              "status", "reviewStatus"
         FROM "RagDocument" WHERE "organizationId" = $1 ORDER BY "id"`, process.env.RULES_ORG ?? 'trijya')
  } finally {
    await db.$disconnect()
  }
}

function previousNight(file: string): string | null {
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < date).sort().reverse() : []
  for (const d of dirs) if (fs.existsSync(path.join(root, d, file))) return path.join(root, d)
  return null
}

function itemRuns(dir: string | null, splits: string[]): Record<string, ItemRun> {
  const runs: Record<string, ItemRun> = {}
  for (const s of splits) {
    const p = dir ? path.join(dir, `${s}.hret.json`) : ''
    if (!p || !fs.existsSync(p)) continue
    const r = JSON.parse(fs.readFileSync(p, 'utf8')) as HarnessResult
    for (const it of r.items ?? []) runs[it.id] = { id: it.id, reached: !!it.reached, retrieved: it.retrieved ?? [], filterHarm: !!(it as { filterHarm?: boolean }).filterHarm }
  }
  return runs
}

async function main(): Promise<number> {
  const cur = await snapshot()
  writeFileAtomic(path.join(out, 'registry-snapshot.json'), JSON.stringify(cur) + '\n')
  const prevDir = previousNight('registry-snapshot.json')
  if (!prevDir) {
    console.log('registry replay: first snapshot recorded (baseline), nothing to compare')
    return 0
  }
  const prev = JSON.parse(fs.readFileSync(path.join(prevDir, 'registry-snapshot.json'), 'utf8')) as RegistryRow[]
  const changes = changedRows(prev, cur)
  const items = readJsonl<CandidateItem>(f.need('items')).filter((it) => it.split === 'BY-DEV' || it.split === 'BY-VAL')
  let after: Record<string, ItemRun> = {}
  const covered = coveringItems(changes, items)
  if (covered.length) {
    const ids = path.join(out, 'registry-replay-ids.txt')
    fs.writeFileSync(ids, covered.map((c) => c.id).join('\n') + '\n')
    const cfg = JSON.parse(fs.readFileSync(path.join(repo, 'scripts/ops/nightly.config.json'), 'utf8')) as { harness: { cmd: string[]; timeoutMin: number } }
    const res = path.join(out, 'registry-replay.hret.json')
    const vars: Record<string, string> = { gold: process.env.NIGHTLY_GOLD_DIR ?? '', manifest: '', items: '', out: res, split: 'REGISTRY' }
    const [cmd, ...args] = [...cfg.harness.cmd, '--ids', ids].map((c) => c.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? ''))
    const r = spawnSync(cmd!, args, { cwd: repo, encoding: 'utf8', timeout: cfg.harness.timeoutMin * 60_000, shell: process.platform === 'win32' })
    if (r.status !== 0) throw new Error(`harness re-run failed (exit ${r.status ?? r.signal})`)
    after = itemRuns(out, ['registry-replay'])
  }
  const docState = new Map(cur.map((r) => [r.id, r.jurisdictionState]))
  const report = evaluateRegistryReplay({ changes, items, before: itemRuns(prevDir, ['BY-DEV', 'BY-VAL']), after, docState })
  writeFileAtomic(path.join(out, 'registry-replay.json'), JSON.stringify(report, null, 2) + '\n')
  writeFileAtomic(path.join(out, 'registry-replay.md'), [
    `# Registry replay ${date} (M-OPS-12)`, '',
    report.ran ? `${report.changes.length} changed row(s); ${report.covered.length} covering item(s); coverage ${((report.coverage ?? 0) * 100).toFixed(0)}%.` : 'No registry change since the last snapshot: no run.',
    `Data-content (registry part): **${report.dataContent ? 'clean' : 'NOT clean'}**${report.reasons.length ? ` - ${report.reasons.join('; ')}` : ''}`, '',
    ...report.changes.map((c) => `- ${c.id}: ${c.fields.join(', ')}${report.uncoveredRows.includes(c.id) ? ' (no covering item: waits for the next gate)' : ''}`),
    ...(report.crossState.length ? ['', '## Cross-state citations', '', ...report.crossState.map((x) => `- ${x.itemId} (${x.itemState}) cites ${x.docId} (${x.docState})`)] : []), '',
  ].join('\n'))
  if (report.ran) writeAlertFile({ id: 'AL-28-registry', ok: !report.failed, severity: 'crit', maxAgeH: 24 * 30, msg: report.failed ? `registry replay failed: ${report.reasons.join('; ')}` : 'registry replay clean' })
  console.log(`registry replay ${date}: ${report.ran ? `${report.changes.length} changes, data-content ${report.dataContent}` : 'no change'}`)
  return report.failed ? 1 : 0
}

main().then((c) => { process.exitCode = c }, (e) => {
  console.error(`registry replay failed: ${(e as Error).message}`)
  try { writeAlertFile({ id: 'AL-28-registry', ok: false, severity: 'crit', maxAgeH: 24 * 30, msg: `registry replay failed to run: ${(e as Error).message}` }) } catch { /* reported by the stale check */ }
  process.exitCode = 2
})

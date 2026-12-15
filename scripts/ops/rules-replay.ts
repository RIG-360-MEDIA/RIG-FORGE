/**
 * Nightly rules replay CLI (plan ST0.11.04, ST7.02.08; M-OPS-11, TH-31, AL-28).
 * Read-only role only (FORGE_RO_DATABASE_URL, privilege-checked), BY-VAL
 * rule-type items + RULE-PROBE items only, no holdout. Runs with 0 rules
 * until S5.07 ("0 rules"). Before RULES_FIRST is on it is report-only.
 *
 *   npx tsx scripts/ops/rules-replay.ts --items rule-items.jsonl [--items-probe rule-probe.jsonl] \
 *     --out ~/forge-ops/nightly/<date> [--last last-judged-rules.json] [--rows rows.json]
 *
 * Items: RuleItem lines (scripts/ops/rules/replay.ts). --last is the last
 * JUDGED run's rules-replay.json (the baseline only moves when a run is
 * judged). --rows replaces the database with a JSON export (sandbox drills).
 * Writes rules-replay.json / .md and a row in rules-series.csv (data_hash
 * series). AL-28 fires on an unexplained change or a failed run.
 */
import fs from 'node:fs'
import path from 'node:path'

import { writeAlertFile } from './lib/alert-file'
import { flags, readJsonl, writeFileAtomic } from './lib/cli'
import { openReadOnly } from './lib/readonly-db'
import { parseRange, replayRules, type ApprovalRow, type Outcome, type RuleItem, type RulesReplayReport, type StateRuleRow } from './rules/replay'

const f = flags()
const out = path.resolve(f.need('out'))
const date = path.basename(out)

interface Raw {
  id: string; state: string; documentId: string; documentName: string; parameter: StateRuleRow['parameter']; useType: string
  terrain: 'plains' | 'hills' | null; pa: string | null; rw: string | null; value: string | null; valueText: string | null
  unitSi: string; page: number; originalText: string; effectiveFrom: Date | null; effectiveTo: Date | null
  reviewedBy: string | null; reviewedAt: Date | null
}

async function loadRows(): Promise<{ rows: StateRuleRow[]; approvals: ApprovalRow[] }> {
  const file = f.opt('rows')
  let raw: Raw[]
  if (file) raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Raw[]
  else {
    const db = await openReadOnly()
    try {
      raw = await db.$queryRawUnsafe<Raw[]>(
        `SELECT r."id", d."jurisdictionState" AS state, r."documentId", d."fileName" AS "documentName", r."parameter", r."useType", r."terrain",
                r."plotAreaRange"::text AS pa, r."roadWidthRange"::text AS rw, r."value"::text AS value, r."valueText", r."unitSi", r."page",
                r."originalText", r."effectiveFrom", r."effectiveTo", r."reviewedBy", r."reviewedAt"
           FROM "Rule" r JOIN "RagDocument" d ON d."id" = r."documentId"
          WHERE r."organizationId" = $1 AND r."reviewStatus" = 'approved'
            AND d."reviewStatus" = 'approved' AND d."status" = 'notified' AND d."jurisdictionState" IS NOT NULL`,
        process.env.RULES_ORG ?? 'trijya')
    } finally {
      await db.$disconnect()
    }
  }
  const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null)
  const rows = raw.map((r) => ({
    id: r.id, state: r.state, documentId: r.documentId, documentName: r.documentName, parameter: r.parameter, useType: r.useType, terrain: r.terrain,
    plotArea: parseRange(r.pa), roadWidth: parseRange(r.rw), value: r.value === null ? null : Number(r.value), valueText: r.valueText,
    unitSi: r.unitSi, page: r.page, originalText: r.originalText, effectiveFrom: day(r.effectiveFrom), effectiveTo: day(r.effectiveTo),
  }))
  const approvals = raw.filter((r) => r.reviewedAt).map((r) => ({ ruleId: r.id, reviewer: r.reviewedBy, at: new Date(r.reviewedAt!).toISOString() }))
  return { rows, approvals }
}

async function main(): Promise<number> {
  const items = [...readJsonl<RuleItem>(f.need('items')), ...(f.opt('items-probe') ? readJsonl<RuleItem>(f.opt('items-probe')!) : [])]
  const lastFile = f.opt('last')
  const last = lastFile && fs.existsSync(lastFile) ? (JSON.parse(fs.readFileSync(lastFile, 'utf8')) as { at: string; ruleIds: string[]; outcomes: Record<string, Outcome> }) : null
  const { rows, approvals } = await loadRows()
  const now = new Date().toISOString()
  const ids = new Set(rows.map((r) => r.id))
  const changedRuleIds = [
    ...approvals.filter((a) => !last || a.at > last.at).map((a) => a.ruleId),
    ...(last?.ruleIds ?? []).filter((id) => !ids.has(id)),
  ]
  const report: RulesReplayReport = replayRules({ rows, items, last, approvals, changedRuleIds: [...new Set(changedRuleIds)], now })
  writeFileAtomic(path.join(out, 'rules-replay.json'), JSON.stringify({ at: now, ruleIds: [...ids], ...report }, null, 2) + '\n')
  const md = [
    `# Rules replay ${date} (M-OPS-11, TH-31)`, '',
    rows.length ? `${report.rules} approved rules; ${report.items} items; rules data_hash ${report.rulesDataHash.slice(0, 16)}.` : '0 rules (runs with 0 rules until S5.07).',
    `Data-content (rules part): **${report.dataContent ? 'clean' : 'FAILED'}**${report.reasons.length ? ` - ${report.reasons.join('; ')}` : ''}`,
    `Coverage of changed rules: ${report.coverage === null ? 'no changed rules' : `${(report.coverage * 100).toFixed(0)}%`}`, '',
    '## Outcome changes vs the last judged run', '',
    ...(report.changes.length ? report.changes.map((c) => `- ${c.itemId}: ${c.before.ruleId ?? c.before.kind} ${c.before.value ?? ''} -> ${c.after.ruleId ?? c.after.kind} ${c.after.value ?? ''} (${c.after.verdict}); ${c.explainedBy ? `explained by approval of ${c.explainedBy.ruleId} by ${c.explainedBy.reviewer} at ${c.explainedBy.at}` : '**UNEXPLAINED**'}`) : ['- none']),
    '', '## Changed rules: exercising items (minimum 3)', '',
    ...(report.perRule.length ? report.perRule.map((r) => `- ${r.ruleId}: ${r.exercising} items, ${r.notCorrect} not correct${r.measured ? '' : ' - NOT MEASURED'}`) : ['- none']), '',
  ].join('\n')
  writeFileAtomic(path.join(out, 'rules-replay.md'), md)
  const series = path.join(path.dirname(out), 'rules-series.csv')
  if (!fs.existsSync(series)) fs.writeFileSync(series, 'date,rules,items,rulesDataHash,changes,unexplained,dataContent\n')
  fs.appendFileSync(series, `${date},${report.rules},${report.items},${report.rulesDataHash},${report.changes.length},${report.unexplained.length},${report.dataContent}\n`)
  writeAlertFile({ id: 'AL-28', ok: report.unexplained.length === 0, severity: 'crit', maxAgeH: 26, msg: report.unexplained.length ? `rules replay: ${report.unexplained.length} unexplained outcome change(s): ${report.unexplained.slice(0, 5).map((c) => c.itemId).join(', ')} (RB-14 pattern: withdraw or re-review the rule)` : `rules replay clean (${report.rules} rules)` })
  console.log(`rules replay ${date}: ${report.changes.length} changes, ${report.unexplained.length} unexplained, data-content ${report.dataContent}`)
  return report.unexplained.length ? 1 : 0
}

main().then((c) => { process.exitCode = c }, (e) => {
  console.error(`rules replay failed: ${(e as Error).message}`)
  try { writeAlertFile({ id: 'AL-28', ok: false, severity: 'crit', maxAgeH: 26, msg: `rules replay failed to run: ${(e as Error).message}` }) } catch { /* the stale-file check reports it */ }
  process.exitCode = 2
})

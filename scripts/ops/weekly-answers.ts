/**
 * Weekly answer runs: guard and H-MON comparison CLI (plan ST7.01.04; TH-29, D-22, AL-22, AL-12).
 *
 *   npx tsx scripts/ops/weekly-answers.ts budget --plan plan.json --spend cost-series.csv --cap 30
 *     plan.json: [{provider, expectedCalls, headroomCalls, expectedCost}] (generation and judge)
 *     cost-series.csv: date,amount rows (month-to-date is summed); exit 0 = run, 10 = skipped
 *     (SKIPPED-QUOTA / SKIPPED-BUDGET is recorded as "not measured", never estimated)
 *   npx tsx scripts/ops/weekly-answers.ts hmon --prod prod.json --off off.json [--confirm-prod a.json --confirm-off b.json] --out hmon.md
 *     *.json: [{id, correct}] per MON-PROD item, same items both legs; exit 3 = BLOCK
 *
 * The weekly cron calls `budget` first and runs the answer harness only on exit 0.
 * MON-PROD itself runs in forge-holdout (class R-MON); this compares counts only.
 */
import fs from 'node:fs'

import { writeAlertFile } from './lib/alert-file'
import { flags, writeFileAtomic } from './lib/cli'
import { budgetGuard, hmonCompare, hmonVerdict, type PairedItem, type ProviderPlan } from './weekly/guards'

const [cmd] = process.argv.slice(2)
const f = flags(process.argv.slice(3))

function monthToDate(csvFile: string, now = new Date()): number {
  if (!fs.existsSync(csvFile)) return 0
  const month = now.toISOString().slice(0, 7)
  return fs.readFileSync(csvFile, 'utf8').split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => c[0]?.startsWith(month)).reduce((s, c) => s + (Number(c[1]) || 0), 0)
}

function paired(prodFile: string, offFile: string): PairedItem[] {
  const prod = new Map((JSON.parse(fs.readFileSync(prodFile, 'utf8')) as Array<{ id: string; correct: boolean }>).map((x) => [x.id, x.correct]))
  const off = JSON.parse(fs.readFileSync(offFile, 'utf8')) as Array<{ id: string; correct: boolean }>
  if (off.length !== prod.size || off.some((x) => !prod.has(x.id))) throw new Error('H-MON legs do not hold the same items')
  return off.map((x) => ({ id: x.id, production: prod.get(x.id)!, offProduction: x.correct }))
}

if (cmd === 'budget') {
  const plans = JSON.parse(fs.readFileSync(f.need('plan'), 'utf8')) as ProviderPlan[]
  const cap = Number(f.need('cap'))
  const d = budgetGuard(plans, monthToDate(f.need('spend')), cap)
  if (d.run) {
    writeAlertFile({ id: 'AL-22', ok: !d.warn, severity: 'warn', maxAgeH: 24 * 8, msg: d.warn ? `eval spend after this week ${d.monthAfter.toFixed(2)} is above 80% of the D-22 cap ${cap} (RB-03)` : 'eval budget ok' })
    console.log(`run: month after ${d.monthAfter.toFixed(2)} of cap ${cap}`)
  } else {
    writeAlertFile({ id: 'AL-12-weekly', ok: false, severity: 'warn', maxAgeH: 24 * 8, msg: `weekly answer run ${d.status}: ${d.reason}; the week is "not measured" (owner decides, D-22)` })
    console.log(`${d.status}: ${d.reason}`)
    process.exitCode = 10
  }
} else if (cmd === 'hmon') {
  const first = hmonCompare(paired(f.need('prod'), f.need('off')))
  const confirming = f.opt('confirm-prod') && f.opt('confirm-off') ? hmonCompare(paired(f.opt('confirm-prod')!, f.opt('confirm-off')!)) : null
  const verdict = hmonVerdict(first, confirming)
  const row = (n: string, r: ReturnType<typeof hmonCompare>) => `| ${n} | ${r.both} | ${r.productionOnly} | ${r.offProductionOnly} | ${r.neither} | ${r.p.toExponential(2)} | ${r.signal ? 'drop' : '-'} |`
  writeFileAtomic(f.need('out'), [
    '# H-MON paired comparison (TH-29, block-only)', '',
    '| run | both | production only | off-production only | neither | one-sided McNemar p | signal |', '|---|---|---|---|---|---|---|',
    row('first', first), ...(confirming ? [row('confirming', confirming)] : []), '',
    `Verdict: **${verdict}**. A clean H-MON never passes a quality threshold; it can only block. Low sensitivity (05 section 7.1): a 15-point drop is confirmed with probability 0.25-0.53.`, '',
  ].join('\n'))
  if (verdict === 'BLOCK') writeAlertFile({ id: 'AL-23-hmon', ok: false, severity: 'crit', maxAgeH: 24 * 8, msg: 'H-MON confirmed a paired production drop on MON-PROD: BLOCK, roll back the last switched unit (RB-01)' })
  console.log(`H-MON: ${verdict}`)
  process.exitCode = verdict === 'BLOCK' ? 3 : 0
} else {
  console.error('usage: weekly-answers.ts budget ... | hmon ...')
  process.exitCode = 64
}

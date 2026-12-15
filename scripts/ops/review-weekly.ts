/**
 * Weekly review sheet and BY-REAL candidates (plan ST7.03.02, ST7.03.03). Read-only role.
 *
 *   npx tsx scripts/ops/review-weekly.ts sample --out program/real-review [--week 2026-W51]
 *     -> <out>/<week>.csv: down-voted (all), sampled (<= 20, stratified), up-voted (<= 5);
 *        columns for the architect: verdict (05 class), rely (yes/no), stage, note
 *   npx tsx scripts/ops/review-weekly.ts candidates --out program/gold/real/candidates-<week>.jsonl [--status gold_candidate]
 *     -> question only + slot context, identity numbers masked, for the S0.12 labelling pipeline
 *
 * Eval account rows are excluded by EVAL_ACCOUNT_USER_ID (and by "isEval" once S0.08 is live).
 * Questions in the sheet are masked; answers are read on the review page, never copied here.
 */
import path from 'node:path'

import { flags, writeFileAtomic } from './lib/cli'
import { openReadOnly } from './lib/readonly-db'
import { isoWeek, languageOf, routeGroup, toCandidate, weeklySample, type FeedbackRow, type LogRow } from './review/sample'
import { maskSensitive } from '@/lib/privacy/sensitive'

const [cmd] = process.argv.slice(2)
const f = flags(process.argv.slice(3))
const evalIds = (process.env.EVAL_ACCOUNT_USER_ID ?? '').split(',').map((s) => s.trim()).filter(Boolean)

function weekRange(week: string): [Date, Date] {
  const [y, w] = week.split('-W').map(Number)
  const jan4 = new Date(Date.UTC(y!, 0, 4))
  const monday = new Date(jan4.getTime() - ((jan4.getUTCDay() || 7) - 1) * 86_400_000 + (w! - 1) * 7 * 86_400_000)
  return [monday, new Date(monday.getTime() + 7 * 86_400_000)]
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

async function main(): Promise<number> {
  const db = await openReadOnly()
  try {
    if (cmd === 'sample') {
      const week = f.opt('week') ?? isoWeek(new Date(Date.now() - 7 * 86_400_000))
      const [from, to] = weekRange(week)
      const logs = (await db.$queryRawUnsafe<LogRow[]>(
        `SELECT "id", "route", "question", "userId", "createdAt"::text AS "createdAt", "state", "area" FROM "RagQueryLog" WHERE "createdAt" >= $1 AND "createdAt" < $2`, from, to))
      const feedback = await db.$queryRawUnsafe<FeedbackRow[]>(`SELECT "id", "queryLogId", "rating", "userId" FROM "RagFeedback" WHERE "createdAt" >= $1`, from)
      const s = weeklySample({ logs, feedback, evalUserIds: evalIds, week })
      const lines = [['kind', 'queryLogId', 'route', 'language', 'question', 'verdict', 'rely', 'stage', 'note'].join(',')]
      for (const [kind, rows] of [['down-voted', s.downVoted], ['sampled', s.sampled], ['up-voted', s.upVoted]] as const) {
        for (const r of rows) lines.push([kind, r.id, routeGroup(r.route), languageOf(r.question), maskSensitive(r.question).text, '', '', '', ''].map(csvCell).join(','))
      }
      const out = path.join(f.need('out'), `${week}.csv`)
      writeFileAtomic(out, lines.join('\n') + '\n')
      console.log(`${week}: ${s.downVoted.length} down-voted, ${s.sampled.length} sampled, ${s.upVoted.length} up-voted -> ${out}`)
      return 0
    }
    if (cmd === 'candidates') {
      const status = f.opt('status', 'gold_candidate')!
      const rows = await db.$queryRawUnsafe<LogRow[]>(
        `SELECT q."id", q."route", q."question", q."userId", q."createdAt"::text AS "createdAt", q."state", q."area"
           FROM "RagFeedback" fb JOIN "RagQueryLog" q ON q."id" = fb."queryLogId" WHERE fb."reviewStatus" = $1`, status)
      const real = rows.filter((r) => !(r.userId && evalIds.includes(r.userId)))
      const cands = [...new Map(real.map((r) => [r.id, toCandidate(r)])).values()]
      writeFileAtomic(f.need('out'), cands.map((c) => JSON.stringify(c)).join('\n') + (cands.length ? '\n' : ''))
      console.log(`${cands.length} gold candidate(s) -> ${f.need('out')} (labelling: two gold-labellers + adjudicator + architect, S0.12)`)
      return 0
    }
    console.error('usage: review-weekly.ts sample ... | candidates ...')
    return 64
  } finally {
    await db.$disconnect()
  }
}

main().then((c) => { process.exitCode = c }, (e) => { console.error(`review-weekly failed: ${(e as Error).message}`); process.exitCode = 2 })

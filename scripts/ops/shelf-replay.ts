/**
 * Nightly shelf replay CLI (plan ST0.11.03 (2), ST7.02.05; M-OPS-10, TH-27, AL-24).
 * Read-only: live entries come from the read-only role (FORGE_RO_DATABASE_URL)
 * or from --live (a JSON export); the matcher runs in-process; nothing is written
 * to the database and no answer is generated. No holdout, no key.
 *
 *   npx tsx scripts/ops/shelf-replay.ts --probes shelf-probe.jsonl --annotated annotated.jsonl \
 *     --out ~/forge-ops/nightly/<date> [--live live.json] [--replay by-dev-val.jsonl] [--judgments judged.json]
 *
 * Writes shelf-replay.md and shelf-replay.json, and a row in shelf-series.csv.
 * The matcher is lib/shelf/match.ts bestMatch (PR #21; override with
 * SHELF_MATCHER_MODULE). Only an 'exact' match is a serve. While the shelf is
 * not in this build the report says "not measured". AL-24 is written only when
 * SHELF_REPLAY_ALERTS=1 (set once the shelf flag is on), so a shelf that is off
 * does not page.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { writeAlertFile } from './lib/alert-file'
import { flags, readJsonl, writeFileAtomic } from './lib/cli'
import { openReadOnly } from './lib/readonly-db'
import type { AnnotatedEntry, Axis, Probe } from './shelf/probes'
import { replayShelf, type LiveEntry, type Matcher, type ReplayItem } from './shelf/replay'

const f = flags()
const repo = path.resolve(__dirname, '..', '..')
const out = path.resolve(f.need('out'))

async function liveEntries(annotated: Map<string, AnnotatedEntry>): Promise<LiveEntry[]> {
  type Row = { id: string; question: string; aliases: string[]; state: string | null }
  let rows: Row[]
  const live = f.opt('live')
  if (live) rows = JSON.parse(fs.readFileSync(live, 'utf8')) as Row[]
  else {
    const db = await openReadOnly()
    try {
      rows = await db.$queryRawUnsafe<Row[]>(`SELECT "id", "question", "aliases", "state" FROM "ApprovedAnswer" WHERE "status" = 'active'`)
    } finally {
      await db.$disconnect()
    }
  }
  return rows.map((r) => ({
    entryId: r.id, question: r.question, aliases: r.aliases ?? [], state: r.state,
    slots: Object.fromEntries(Object.entries(annotated.get(r.id)?.slots ?? {}).map(([k, v]) => [k, v!.value])) as Partial<Record<Axis, string>>,
  }))
}

async function loadMatcher(): Promise<Matcher | null> {
  const mod = process.env.SHELF_MATCHER_MODULE || path.join(repo, 'lib/shelf/match.ts')
  if (!fs.existsSync(mod)) return null
  const m = (await import(pathToFileURL(mod).href)) as {
    bestMatch?: (q: string, scope: { state?: string | null }, c: Array<{ id: string; question: string; aliases: string[]; state: string | null }>, e: null) => { id: string; kind: string } | null
  }
  if (typeof m.bestMatch !== 'function') return null
  const best = m.bestMatch
  return (question, slots, entries) => {
    const hit = best(question, { state: slots.state ?? null }, entries.map((e) => ({ id: e.entryId, question: e.question, aliases: e.aliases ?? [], state: e.state })), null)
    return hit && hit.kind === 'exact' ? hit.id : null
  }
}

async function main(): Promise<number> {
  const probes = readJsonl<Probe>(f.need('probes'))
  const annotated = new Map(readJsonl<AnnotatedEntry>(f.need('annotated')).map((e) => [e.entryId, e]))
  const matcher = await loadMatcher()
  const date = path.basename(out)
  let report
  if (!matcher) {
    report = { th27: 'NOT MEASURED', reasons: ['shelf matcher (lib/shelf/match.ts, PR #21) is not in this build'], nearMissTotal: probes.filter((p) => p.kind === 'near_miss').length, wrongServes: [] }
  } else {
    const entries = await liveEntries(annotated)
    const replayFile = f.opt('replay')
    const judgmentsFile = f.opt('judgments')
    report = await replayShelf({
      entries, probes, matcher,
      replayItems: replayFile ? readJsonl<ReplayItem>(replayFile) : [],
      judgments: judgmentsFile ? (JSON.parse(fs.readFileSync(judgmentsFile, 'utf8')) as Record<string, 'same' | 'differs'>) : {},
    })
  }
  writeFileAtomic(path.join(out, 'shelf-replay.json'), JSON.stringify(report, null, 2) + '\n')
  const r = report as Awaited<ReturnType<typeof replayShelf>>
  const md = [
    `# Shelf replay ${date} (M-OPS-10, TH-27)`, '',
    `TH-27: **${r.th27}**${r.reasons.length ? ` - ${r.reasons.join('; ')}` : ''}`, '',
    ...(r.entries !== undefined ? [
      `- entries ${r.entries}, servable ${r.servableEntries} (not served below 8 near-misses / 2 per axis: ${r.notServable.length})`,
      `- near-miss probes ${r.nearMissTotal}, wrong-serves ${r.wrongServes.length}, Wilson upper ${(r.wrongServeUpper * 100).toFixed(2)}%`,
      `- paraphrase recall ${r.paraphraseServed}/${r.paraphraseTotal}${r.recall ? ` (${(r.recall.p * 100).toFixed(1)}%, CI ${(r.recall.low * 100).toFixed(1)}-${(r.recall.high * 100).toFixed(1)})` : ''}`,
      `- BY-DEV/BY-VAL replay matches ${r.replayMatches.length} (to judge: ${r.replayMatches.filter((m) => m.judged === 'unjudged').length})`,
      '', '## Wrong-serves', '', ...(r.wrongServes.length ? r.wrongServes.map((w) => `- ${w.probeId}: served ${w.servedEntryId} (${w.why})`) : ['- none']),
      '', '## Per-entry coverage below minimum', '', ...(r.notServable.length ? r.notServable.map((e) => `- ${e.entryId}: ${e.nearMiss} near-misses ${JSON.stringify(e.perAxis)}`) : ['- none']),
    ] : []), '',
  ].join('\n')
  writeFileAtomic(path.join(out, 'shelf-replay.md'), md)
  const series = path.join(path.dirname(out), 'shelf-series.csv')
  if (!fs.existsSync(series)) fs.writeFileSync(series, 'date,th27,nearMiss,wrongServes,paraphraseServed,paraphraseTotal,replayMatches\n')
  fs.appendFileSync(series, `${date},${r.th27},${r.nearMissTotal ?? 0},${r.wrongServes?.length ?? 0},${r.paraphraseServed ?? ''},${r.paraphraseTotal ?? ''},${r.replayMatches?.length ?? ''}\n`)
  if (process.env.SHELF_REPLAY_ALERTS === '1') {
    writeAlertFile({ id: 'AL-24', ok: r.th27 === 'PASS', severity: 'crit', maxAgeH: 26, msg: r.th27 === 'PASS' ? 'shelf replay clean' : `live shelf ${r.th27}: ${r.reasons.join('; ')} (RB-14)` })
  }
  console.log(`shelf replay ${date}: TH-27 ${r.th27}`)
  return r.th27 === 'FAIL' ? 1 : 0
}

main().then((c) => { process.exitCode = c }, (e) => { console.error(`shelf replay failed: ${(e as Error).message}`); process.exitCode = 2 })

/** The worker's side of the report: puts it into a Word file in the locked document box. */
import type { CoworkerDb } from './db'
import { jobReport, type JobReport, type ReportLine } from './job-report'
import type { Block, OfficeAnswer, OfficeWork } from './office'
import { OUTCOME_WORDS } from './record-words'

const LOST_MS = 5 * 60_000
const MOST_TRIES = 3
const MOST_ROWS = 300
/** Indian time, as the people who read it live by it. */
const time = (d: Date): string => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ')
const cell = (s: string): string => (s.trim() === '' ? '-' : [...s.replace(/\s+/g, ' ')].slice(0, 900).join(''))
const words = (l: ReportLine): string => (l.words ? `${l.what}: ${l.words}` : l.what)

function table(title: string, head: string[], rows: string[][], none: string): Block[] {
  if (rows.length === 0) return [{ kind: 'heading', level: 2, text: title }, { kind: 'text', text: none }]
  return [{ kind: 'heading', level: 2, text: title }, { kind: 'table', rows: [head, ...rows.slice(0, MOST_ROWS).map((r) => r.map(cell))] }, ...(rows.length > MOST_ROWS ? [{ kind: 'text' as const, text: `Only the first ${MOST_ROWS} of ${rows.length} are here.` }] : [])]
}
export function reportBlocks(r: JobReport, now: Date): Block[] {
  const facts: string[][] = [['What was asked', r.goal ?? 'Not shown: only the person sees the words'], ['Person', r.person], ['Coworker', r.coworker], ['Project', r.project ?? '-'], ['Started', `${time(r.startedAt)}, by: ${r.startedWords}`], ['Ended', r.endedAt ? `${time(r.endedAt)}. ${r.endedWords}` : r.endedWords],
    ['Outcomes', `${r.counts.done} done, ${r.counts.blocked} blocked or not done, ${r.counts.unsure} not sure, ${r.counts.open} still open, ${r.counts.read} things looked up`], ['The record', r.chain.words]]
  const lines = (title: string, all: readonly ReportLine[], none: string): Block[] => table(title, ['When', 'What', 'Outcome', 'Why'], all.map((l) => [time(l.at), words(l), OUTCOME_WORDS[l.outcome], [l.why, l.proof && `The service said: ${l.proof}.`, l.takenBack && 'It was taken back afterwards.'].filter(Boolean).join(' ')]), none)
  const money = (n: number, noPrice: number): string => `Rs ${n.toFixed(2)}${noPrice > 0 ? ` and ${noPrice} calls without a price` : ''}`
  return [
    { kind: 'table', rows: [['Fact', 'Value'], ...facts.map((f) => f.map(cell))] },
    ...(r.cut ? [{ kind: 'text' as const, text: 'This job has very many steps. Only the newest ones are in this report.' }] : []),
    ...table('Who said yes or no', ['When', 'Who', 'Answer', 'To what'], r.agreed.flatMap((l) => [...(l.yes ? [[time(l.yes.at), l.yes.by, 'Yes', words(l)]] : []), ...(l.no ? [[time(l.no.at), l.no.by, 'No', words(l)]] : [])]), 'Nobody was asked for a yes.'),
    ...lines('What was sent', r.sent, 'Nothing was sent.'), ...lines('What was done or made', r.done.filter((l) => l.risk !== 'S'), 'Nothing.'), ...lines('What was blocked or did not happen', r.blocked, 'Nothing.'),
    ...lines('What is not sure', r.unsure, 'Nothing.'), ...lines('What is still open', r.open, 'Nothing.'),
    ...table('What was opened', ['Name'], (r.opened ?? []).map((n) => [n]), r.opened === null ? 'Not shown: only the person sees the names.' : 'Nothing was opened.'),
    ...(r.looked.length > 0 ? table('Checks of the firm', ['Result'], r.looked.map((x) => [x]), '') : []),
    ...table('Models used', ['Model', 'Calls', 'Cost'], r.cost.models.map((m) => [m.name, String(m.calls), money(m.rupees, m.noPrice)]), 'No model was used.'),
    { kind: 'text', text: `Made by Forge from its record on ${time(now)}, Indian time. No model wrote any of it.` },
  ]
}

export class ReportMaker {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; office: { open: (w: OfficeWork, signal?: AbortSignal) => Promise<OfficeAnswer> }; now?: () => number }) { this.now = cfg.now ?? Date.now }

  async runOne(): Promise<boolean> {
    const now = new Date(this.now())
    const [r] = await this.cfg.db.tx((q) => q<{ id: string; organizationId: string; userId: string; jobId: string; tries: number }>(
      `UPDATE "CoworkerReport" SET "status" = 'running', "startedAt" = $1::timestamptz, "tries" = "tries" + 1 WHERE "id" = (SELECT "id" FROM "CoworkerReport" WHERE "status" = 'asked' OR ("status" = 'running' AND "startedAt" <= $2::timestamptz) ORDER BY "askedAt" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, now.toISOString(), new Date(now.getTime() - LOST_MS).toISOString()))
    if (!r) return false
    // Asked again here: an admin of an hour ago may not be one now.
    const report = r.tries > MOST_TRIES ? null : await jobReport(this.cfg.db, { orgId: r.organizationId, userId: r.userId }, r.jobId)
    const made = report ? await this.cfg.office.open({ do: 'make', type: 'word', spec: { name: 'Report', title: 'Report of a job', letterhead: null, blocks: reportBlocks(report, now) } }) : null
    const bytes = made?.ok ? Buffer.from(made.value.bytes as Uint8Array) : null
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerReport" SET "status" = $3, "bytes" = $4, "doneAt" = $5::timestamptz WHERE "id" = $1 AND "status" = 'running' AND "tries" = $2::int`, r.id, r.tries, bytes ? 'done' : 'failed', bytes, new Date(this.now()).toISOString()))
    return true
  }
}

/**
 * What the picker shows about each model (M03) and which ones are grey and why (M05). The labels come from what is known of a
 * model, never from its name. The reason under a grey one is the very answer the model door would give (model-rule.ts).
 */
import type { CoworkerDb, Query } from './db'
import { LABELS, labelRank } from './labels'
import { coworkerFor } from './mates'
import { cheapest, chooseModel, forTalk, offUntil, stepPrice, AUTO } from './model-choice'
import { listModels, type ListedModel } from './model-list'
import { maySee, needsOf, WHY_NOT, whyNotModel, type ModelNo } from './model-rule'
import { purses, rupees } from './money'
import type { Person } from './passkeys'
import { skillFor } from './skills'
import { wishedModel } from './model-moves'
import { labelAtStart } from './start'

/** Words a usual job reads and writes, with all its steps, as models count them. */
export interface JobSize { reads: number; writes: number; /** What nine of ten jobs stay under. */ mostReads: number; mostWrites: number; /** From jobs of this firm; else it is only a guess. */ from: number }
export interface Estimate { usual: number; most: number; words: string; /** Costs so much that the person should say yes first. */ big: boolean }
export interface PickModel {
  id: string; name: string; inside: boolean
  /** One or two words of praise, at most two. */
  labels: string[]
  /** Only what an exam or a check has shown. One of ours may work in a browser before its exam, but is not called tested. */
  marks: { tools: boolean; browser: boolean; desktop: boolean; hindi: boolean; pictures: boolean }
  /** "Reads about 45 pages at once" */
  reads: string
  price: string
  /** When its machine is on, and whether it is off now. */
  hours: string | null
  offNow: boolean
  estimate: Estimate | null
  /** Why it cannot be used for this job. Null: it can. */
  no: { why: ModelNo; words: string } | null
}
export interface Picker { models: PickModel[]; /** What Forge would take by itself. */ auto: { modelId: string; name: string; words: string } | null; /** What does or would do the job, and who chose it. */ now: { modelId: string; name: string; by: string; words: string } | null; /** Chosen for this talk already, but not at work before its next step. */ coming: { modelId: string; name: string } | null; /** Set when it only holds outside models back. */ privateTalk: boolean }
export interface PickAsk { coworkerId?: string; /** A talk that is under way. */ jobId?: string; /** What the person has typed so far, and whether files go along: they decide which models may read it. */ goal?: string; files?: boolean; skillId?: string; /** The model the person named for this job. `now` is then what would really do it. */ wish?: string | null }

const USUAL: JobSize = { reads: 150_000, writes: 8_000, mostReads: 500_000, mostWrites: 25_000, from: 0 }
const ENOUGH_JOBS = 3
const RUPEE = 1_000_000
/** From here on the person is asked first: a fixed sum, or a large part of what is left. */
const BIG_RUPEES = 50
const BIG_PART = 0.2
/** A page of text is about this many words as models count them. */
const PAGE = 650

export class ModelPicker {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /**
   * Before something is started: the words about its cost, when it costs so much that the person has to say yes first.
   * Null: nothing to ask. The page asks too, but a yes about money must not depend on how fast a page is.
   */
  async costToAgree(who: Person, a: PickAsk, modelId: string | null | undefined): Promise<string | null> {
    const v = await this.view(who, { ...a, wish: modelId ?? null })
    // One that is not there is refused by the start itself.
    if (modelId && modelId !== AUTO && !v?.models.some((x) => x.id === modelId)) return null
    // One that may not do this job is replaced by another, and that one may cost more.
    const m = v?.models.find((x) => x.id === v.now?.modelId)
    return m?.estimate?.big ? m.estimate.words : null
  }

  view(who: Person, a: PickAsk): Promise<Picker | null> {
    return this.cfg.db.tx(async (q) => {
      const at = new Date(this.now())
      const job = a.jobId ? await talk(q, who, a.jobId) : null
      if (a.jobId && !job) return null
      const c = await coworkerFor(q, who, job?.coworkerId ?? a.coworkerId ?? '')
      if (!c) return null
      const skill = !job && a.skillId ? await skillFor(q, who, a.skillId) : null
      const typed = job && !a.goal && !a.files ? 'public' : labelAtStart(a.goal ?? '', a.files === true, skill?.label ?? null)
      const label = LABELS[Math.max(job?.label ?? 0, labelRank(typed))] ?? 'identity'
      const wanted = { label, needs: needsOf(c.tools) }
      const all = await listModels(q, who)
      const size = await usualSize(q, who.orgId, c.id)
      const left = await moneyLeft(q, who, job?.id ?? null, at)
      const show = all.filter((m) => m.enabled || m.id === job?.modelId)
      const open = show.filter((m) => whyNotModel(m, wanted) === null)
      const ask = { coworkerId: c.id, tools: c.tools, label, now: at }
      const [auto, next] = [await chooseModel(q, who, { ...ask, job: AUTO }), job ? null : await chooseModel(q, who, { ...ask, job: a.wish ?? null })]
      const has = job ? all.find((m) => m.id === job.modelId) : undefined
      const wish = job ? await wishedModel(q, who.orgId, job.id) : null
      const coming = all.find((m) => m.id === wish)
      return {
        coming: coming ? { modelId: coming.id, name: coming.name } : null,
        privateTalk: labelRank(label) >= labelRank('private'),
        auto: auto.ok ? { modelId: auto.modelId, name: auto.name, words: auto.why } : null,
        now: job ? { modelId: job.modelId ?? '', name: has?.name ?? 'A model that is gone', by: forTalk(job) === null ? 'usual' : 'talk', words: job.modelWhy ?? '' } : next?.ok ? { modelId: next.modelId, name: next.name, by: next.by, words: [...next.fell, next.why].join(' ') } : null,
        models: show.map((m) => {
          const no = whyNotModel(m, wanted)
          return { ...facts(m, at), labels: labelsOf(m, open.length > 0 ? open : show), estimate: estimate(m, size, left), no: no && { why: no, words: WHY_NOT[no] } }
        }),
      }
    })
  }
}

interface Talk { id: string; coworkerId: string; modelId: string | null; modelBy: string | null; modelWhy: string | null; label: number }
/** Its label holds for all of it: what was said, remembered, read from files and pictures, and brought back by helpers. */
async function talk(q: Query, who: Person, jobId: string): Promise<Talk | null> {
  const [j] = await q<Talk>(
    `SELECT "id","coworkerId","modelId","modelBy","modelWhy","label" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL AND "checkId" IS NULL`, who.orgId, jobId, who.userId)
  return j ?? null
}

export function facts(m: ListedModel, now: Date): Omit<PickModel, 'labels' | 'estimate' | 'no'> {
  const h = m.settings.hours
  const off = offUntil(m, now)
  return {
    id: m.id, name: m.name, inside: m.isPrivate, reads: `Reads about ${pages(m.contextTokens)} at once`, price: priceWords(m),
    marks: { tools: m.marks.includes('tools'), browser: m.marks.includes('browser'), desktop: m.marks.includes('desktop'), hindi: m.marks.includes('hindi'), pictures: m.isPrivate && maySee(m) },
    hours: h ? (off ? `Off now, ${off}` : `On now, until ${hourEnd(m)}`) : null, offNow: off !== null,
  }
}
const hourEnd = (m: ListedModel): string => { const [h, min] = m.settings.hours!.to.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(min).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` }
const pages = (tokens: number): string => { const n = tokens / PAGE; const r = n < 100 ? Math.round(n / 5) * 5 : Math.round(n / 50) * 50; return `${Math.max(r, 5).toLocaleString('en-IN')} pages` }

/** Rupees for a usual job say more than a price for a million words. */
export function priceWords(m: Pick<ListedModel, 'inMicros' | 'outMicros' | 'isPrivate'>): string {
  const cost = costOf(m, USUAL.reads, USUAL.writes)
  if (cost === 0) return m.isPrivate ? 'Costs nothing extra' : 'No price is entered'
  return `About ${rupees(roundUp(cost))} for a usual job`
}
const costOf = (m: Pick<ListedModel, 'inMicros' | 'outMicros'>, reads: number, writes: number): number => Math.ceil((reads * Number(m.inMicros) + writes * Number(m.outMicros)) / 1000)
/** Paise say nothing in a guess: 0.37 → 0.40, 12.3 → 13. */
const roundUp = (micros: number): number => { const step = micros < RUPEE ? RUPEE / 10 : RUPEE; return Math.ceil(micros / step) * step }

/** Of what the firm allows and what is known, never the name. `among`: the models the person can choose from. */
export function labelsOf(m: ListedModel, among: readonly ListedModel[]): string[] {
  const out: string[] = []
  if (m.isPrivate) out.push('Stays in our office')
  if (m.exams.some((e) => e.mark === 'browser' && e.passed)) out.push('Best for forms')
  if (m.exams.some((e) => e.mark === 'desktop' && e.passed)) out.push('Best for programs')
  if (m.marks.includes('fast')) out.push('Fast')
  if (among.length > 1 && !m.isPrivate && cheapest(among.filter((x) => !x.isPrivate))?.id === m.id && among.some((x) => !x.isPrivate && stepPrice(x) > stepPrice(m))) out.push('Cheapest outside')
  if (among.length > 1 && among.every((x) => x.id === m.id || x.contextTokens * 2 <= m.contextTokens)) out.push('For long papers')
  return out.slice(0, 2)
}

/** What jobs of this coworker used in this firm, with their helpers. */
export async function usualSize(q: Query, orgId: string, coworkerId: string): Promise<JobSize> {
  const [r] = await q<{ n: number; reads: number | null; writes: number | null; mostReads: number | null; mostWrites: number | null }>(
    `WITH RECURSIVE jobs AS (SELECT "id" AS "root", "id" FROM (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "coworkerId" = $2 AND "parentJobId" IS NULL AND "checkId" IS NULL AND "status" = 'done' ORDER BY "createdAt" DESC LIMIT 50) x
       UNION SELECT j."root", c."id" FROM "CoworkerJob" c JOIN jobs j ON c."parentJobId" = j."id" WHERE c."organizationId" = $1),
     sums AS (SELECT j."root", sum(m."tokensIn") AS r, sum(m."tokensOut") AS w FROM jobs j JOIN "CoworkerModelCall" m ON m."organizationId" = $1 AND m."jobId" = j."id" AND m."status" = 'done' GROUP BY 1)
     SELECT count(*)::int AS n, avg(r)::float8 AS "reads", avg(w)::float8 AS "writes", (percentile_cont(0.9) WITHIN GROUP (ORDER BY r))::float8 AS "mostReads", (percentile_cont(0.9) WITHIN GROUP (ORDER BY w))::float8 AS "mostWrites" FROM sums`, orgId, coworkerId)
  return r && r.n >= ENOUGH_JOBS ? { reads: r.reads!, writes: r.writes!, mostReads: r.mostReads!, mostWrites: r.mostWrites!, from: r.n } : USUAL
}
/** The least that is left of any limit that holds for this person or job. Null: nothing is allowed at all. */
async function moneyLeft(q: Query, who: Person, jobId: string | null, now: Date): Promise<number | null> {
  const all = await purses(q, { organizationId: who.orgId, userId: who.userId, id: jobId }, now)
  return all.some((p) => p.scope === 'firm') ? Math.max(0, Math.min(...all.map((p) => Number(p.limit - p.used)))) : null
}
export function estimate(m: ListedModel, s: JobSize, left: number | null): Estimate | null {
  const [usual, most] = [costOf(m, s.reads, s.writes), costOf(m, s.mostReads, s.mostWrites)]
  if (usual === 0) return null
  const [low, high] = [rupees(roundUp(usual)), rupees(roundUp(Math.max(most, usual)))]
  const range = low === high ? low : `${low} to ${high}`
  const words = left === null ? 'Your firm has not allowed any money for outside models yet.'
    : usual > left ? `A job like this costs about ${range}, and only ${rupees(left)} is left. It would stand still on the way.`
      : s.from > 0 ? `Jobs like this cost about ${range} here.` : `A job like this may cost ${range}. That is a guess: there are no finished jobs to compare with yet.`
  return { usual: usual / RUPEE, most: Math.max(most, usual) / RUPEE, words, big: left !== null && (usual >= BIG_RUPEES * RUPEE || usual > left * BIG_PART) }
}

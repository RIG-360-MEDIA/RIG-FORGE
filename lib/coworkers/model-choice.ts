/**
 * Which model does a job (M01, M10). The nearest choice wins: this job, this talk, this coworker, this person, the firm. One
 * that may not be used falls to the next, and the person reads which and why. With no choice at all, or with "auto", Forge
 * takes the cheapest one that is tested for the work. Asked once, when a job starts; the answer is kept with the job.
 */
import type { CoworkerDb, Query } from './db'
import type { Label } from './labels'
import { clockWords, opensAt } from './model-hours'
import { listModels, type ListedModel } from './model-list'
import { needsOf, WHY_NOT, whyNotModel, type ModelNo, type Need } from './model-rule'
import { canPay } from './money'
import { coworkerFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'

export const AUTO = 'auto'
const STAY = 'stay-inside'
export type Level = 'job' | 'talk' | 'coworker' | 'person' | 'firm' | 'auto' | 'change'
export interface Chosen { ok: true; modelId: string; name: string; inside: boolean; by: Level; why: string; /** What was chosen but may not be used, one line each. */ fell: string[] }
export type Choice = Chosen | { ok: false; why: ModelNo | 'no-such-model' }
export interface ChoiceAsk { coworkerId: string; /** Names of all its tools. */ tools: readonly string[]; label: Label; job?: string | null; talk?: string | null; now: Date; /** Does not answer just now, whatever its hours say. */ away?: string | null }

const FROM: Readonly<Record<Exclude<Level, 'auto' | 'change'>, { why: string; was: string }>> = {
  job: { why: 'It was chosen for this job.', was: 'was chosen for this job' },
  talk: { why: 'The job that asked for this uses it.', was: 'does the job that asked for this' },
  coworker: { why: 'It is the one chosen for this coworker.', was: 'was chosen for this coworker' },
  person: { why: 'It is your own usual model.', was: 'is your own usual model' },
  firm: { why: 'It is your firm’s usual model.', was: 'is your firm’s usual model' },
}

export async function chooseModel(q: Query, who: Person, ask: ChoiceAsk): Promise<Choice> {
  const all = await listModels(q, who)
  const wanted = { label: ask.label, needs: needsOf(ask.tools) }
  const fell: string[] = []
  // Work that was meant for a model inside never moves outside by itself.
  let inside = false
  const levels: Array<[keyof typeof FROM, string | null | undefined]> = [['job', ask.job], ['talk', ask.talk], ...(await kept(q, who, ask.coworkerId))]
  for (const [level, id] of levels) {
    if (!id) continue
    if (id === AUTO) break
    const m = all.find((x) => x.id === id) ?? null
    const name = m?.name ?? (await goneName(q, who, id))
    const no = whyNotModel(m, wanted) ?? (inside && !m!.isPrivate ? STAY : null)
    if (!no) return { ok: true, modelId: m!.id, name: m!.name, inside: m!.isPrivate, by: level, why: FROM[level].why, fell }
    if (m?.isPrivate) inside = true
    fell.push(`${name} ${FROM[level].was}, but it is not used. ${no === STAY ? 'It is outside our office, and this job was meant to stay inside.' : WHY_NOT[no]}`)
  }
  const may = all.filter((m) => whyNotModel(m, wanted) === null && (!inside || m.isPrivate))
  // One that costs money, when none is left, would only stand still. One whose machine is off at this time of day waits, but goes on by itself.
  const paid = may.some((m) => stepPrice(m) > BigInt(0)) && (await canPay(q, { organizationId: who.orgId, userId: who.userId, id: null }, ask.now))
  const pays = may.filter((m) => paid || stepPrice(m) === BigInt(0))
  const on = (m: ListedModel): boolean => m.id !== ask.away && offUntil(m, ask.now) === null
  const best = cheapest(pays.filter(on)) ?? cheapest(pays) ?? cheapest(may.filter(on)) ?? cheapest(may)
  if (!best) return { ok: false, why: all.map((m) => whyNotModel(m, wanted)).find((w) => w !== null && w !== 'model-not-available') ?? 'no-such-model' }
  return { ok: true, modelId: best.id, name: best.name, inside: best.isPrivate, by: 'auto', why: autoWhy(best, wanted, ask.now, pays.length < may.length), fell }
}

/** A model that was taken away keeps its row, so people read which one it was. */
async function goneName(q: Query, who: Person, id: string): Promise<string> {
  const [m] = await q<{ name: string }>(`SELECT "name" FROM "CoworkerModel" WHERE "id" = $2 AND "organizationId" IN ($1, '*') ORDER BY ("organizationId" = $1) DESC LIMIT 1`, who.orgId, id)
  return m?.name ?? 'A model that is gone'
}

/** For work the person starts without naming a model: the one this coworker would use today. */
export async function usualModel(q: Query, who: Person, coworkerId: string, now: Date): Promise<string | null> {
  const c = await coworkerFor(q, who, coworkerId)
  const r = c && (await chooseModel(q, who, { coworkerId, tools: c.tools, label: 'work', now }))
  return r?.ok ? r.modelId : null
}

/** For a job that will start by itself: no name, or one that is on now. */
export async function mayName(q: Query, who: Person, modelId: string | null | undefined): Promise<boolean> {
  return !modelId || modelId === AUTO || (await listModels(q, who, modelId)).some((m) => m.enabled)
}
/** Was it chosen for this very talk? Then what the talk starts keeps to it. Older jobs did not write it down; theirs was. */
export const forTalk = (j: { modelId: string | null; modelBy?: string | null }): string | null => (['job', 'talk', 'change', null, undefined].includes(j.modelBy) ? j.modelId : null)

/** What people and admins chose before, nearest first. */
async function kept(q: Query, who: Person, coworkerId: string): Promise<Array<['coworker' | 'person' | 'firm', string]>> {
  const rows = await q<{ userId: string; target: string; modelId: string }>(
    `SELECT "userId","target","modelId" FROM "CoworkerModelChoice" WHERE "organizationId" = $1 AND "userId" IN ($2, '*') AND "target" IN ($3, '*') ORDER BY ("target" <> '*') DESC, ("userId" <> '*') DESC`, who.orgId, who.userId, coworkerId)
  return rows.map((r) => [r.target !== '*' ? 'coworker' : r.userId !== '*' ? 'person' : 'firm', r.modelId])
}

/** A usual step reads much more than it writes. Same price: inside first, then the one that reads more. */
const [READS, WRITES] = [BigInt(20), BigInt(1)]
export const stepPrice = (m: Pick<ListedModel, 'inMicros' | 'outMicros'>): bigint => BigInt(m.inMicros) * READS + BigInt(m.outMicros) * WRITES
export function cheapest<M extends ListedModel>(models: readonly M[]): M | null {
  return [...models].sort((a, b) => Number(stepPrice(a) - stepPrice(b)) || Number(b.isPrivate) - Number(a.isPrivate) || b.contextTokens - a.contextTokens || (a.id < b.id ? -1 : 1))[0] ?? null
}
const TESTED: Readonly<Record<Need, string>> = { tools: 'working with tools', browser: 'working in a browser', desktop: 'working in programs' }
/** "On from 6:07 pm to 8:55 am" when it is off now, else null. */
export function offUntil(m: Pick<ListedModel, 'settings'>, now: Date): string | null {
  const h = m.settings.hours
  return h && opensAt(h, now) ? `on from ${clockWords(h.from)} to ${clockWords(h.to)}` : null
}
function autoWhy(m: ListedModel, wanted: { label: Label; needs: readonly Need[] }, now: Date, noMoney: boolean): string {
  const off = offUntil(m, now)
  return `${autoReason(m, wanted)}${off ? ` It is off now (${off}), and ${noMoney ? 'there is no money left for one that costs something' : 'nothing else may do this'}, so the job waits for it.` : ''}`
}
function autoReason(m: ListedModel, wanted: { label: Label; needs: readonly Need[] }): string {
  if (wanted.label === 'private') return 'Chosen by Forge: this job holds private content, so it stays on our own machines.'
  const act = wanted.needs.filter((n) => m.marks.includes(n)).map((n) => TESTED[n])
  return `Chosen by Forge: the cheapest one you may use${act.length > 0 ? ` that is tested for ${act.join(' and ')}` : ''}.`
}

export interface ChoiceView { coworkerId: string | null; forAll: boolean; modelId: string; name: string }
export type ChoiceFailure = 'not-allowed' | 'no-such-coworker' | 'no-such-model' | ModelNo

/** The usual models: a person's own, and the admin's for the firm. */
export class ModelChoices {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}

  list(who: Person): Promise<ChoiceView[]> {
    return this.cfg.db.tx(async (q) => {
      const names = new Map((await listModels(q, who)).map((m) => [m.id, m.name]))
      const rows = await q<{ userId: string; target: string; modelId: string }>(`SELECT "userId","target","modelId" FROM "CoworkerModelChoice" WHERE "organizationId" = $1 AND "userId" IN ($2, '*') AND "target" NOT LIKE 'side:%' ORDER BY "userId","target"`, who.orgId, who.userId)
      return rows.map((r) => ({ coworkerId: r.target === '*' ? null : r.target, forAll: r.userId === '*', modelId: r.modelId, name: r.modelId === AUTO ? 'Auto' : names.get(r.modelId) ?? 'A model that is gone' }))
    })
  }

  /** Those the person can choose from at all. What a job holds may still rule one out. */
  open(who: Person): Promise<Array<{ id: string; name: string; inside: boolean }>> {
    return this.cfg.db.tx(async (q) => (await listModels(q, who)).filter((m) => m.enabled && m.forYou && !m.off).map((m) => ({ id: m.id, name: m.name, inside: m.isPrivate })))
  }

  /** `modelId` null takes the choice back. Only an admin chooses for everybody. */
  async set(who: Person, a: { coworkerId: string | null; forAll: boolean; modelId: string | null }): Promise<{ ok: true } | { ok: false; why: ChoiceFailure }> {
    return this.cfg.db.tx(async (q) => {
      if (a.forAll && !(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      const c = a.coworkerId ? await coworkerFor(q, who, a.coworkerId) : null
      // A coworker somebody made is theirs alone, so nobody can choose for it for the whole firm.
      if (a.coworkerId && (!c || (a.forAll && c.id.startsWith('own-')))) return { ok: false as const, why: 'no-such-coworker' as const }
      const [user, target, at] = [a.forAll ? '*' : who.userId, a.coworkerId ?? '*', new Date((this.cfg.now ?? Date.now)())]
      let name = 'none'
      if (a.modelId && a.modelId !== AUTO) {
        const m = (await listModels(q, who, a.modelId))[0]
        if (!m) return { ok: false as const, why: 'no-such-model' as const }
        // For work content at the least: a choice that could never be used would only make notes.
        const no = whyNotModel(a.forAll ? { ...m, forYou: true } : m, { label: 'work', needs: c ? needsOf(c.tools) : [] })
        if (no) return { ok: false as const, why: no }
        name = m.name
      } else if (a.modelId) name = 'Auto'
      if (a.modelId) await q(`INSERT INTO "CoworkerModelChoice" ("organizationId","userId","target","modelId","setBy","setAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz) ON CONFLICT ("organizationId","userId","target") DO UPDATE SET "modelId" = EXCLUDED."modelId", "setBy" = EXCLUDED."setBy", "setAt" = EXCLUDED."setAt"`, who.orgId, user, target, a.modelId, who.userId, at.toISOString())
      else await q(`DELETE FROM "CoworkerModelChoice" WHERE "organizationId" = $1 AND "userId" = $2 AND "target" = $3`, who.orgId, user, target)
      if (a.forAll) await appendRecord(q, { orgId: who.orgId, event: 'model-chosen-for-all', jobId: null, actorId: who.userId, summary: `${c?.name ?? 'Every coworker'}: ${name}` }, at)
      return { ok: true as const }
    })
  }
}

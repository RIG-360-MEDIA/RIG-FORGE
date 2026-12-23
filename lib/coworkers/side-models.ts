/**
 * Models that help at the side (M11): one reads pictures, one hears speech, one finds things by their meaning, one looks for
 * tricks in text from outside. Each has a setting of its own. Without one, our own machines do it. The content rule is the
 * same as everywhere (model-rule.ts), and what may not be used never falls to a model outside.
 */
import type { CoworkerDb, Query } from './db'
import type { Label } from './labels'
import { offUntil } from './model-choice'
import { listModels, type ListedModel } from './model-list'
import { WHY_NOT, whyNotModel, type ModelNo } from './model-rule'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'

export const SIDES = ['pictures', 'speech', 'meaning', 'tricks'] as const
export type Side = (typeof SIDES)[number]
export const OFF = 'off'
/** Speech is a program on our own machine, not a model from the list. */
const NOT_LISTED: readonly Side[] = ['speech']
/** The look for tricks protects people, so nobody switches it off. */
const ALWAYS: readonly Side[] = ['tricks']
/** What Forge asks for today. The settings of the others are kept until the part that needs them is there. */
const READY: readonly Side[] = ['pictures', 'speech']
const WORDS: Readonly<Record<Side, { name: string; does: string; note: string }>> = {
  pictures: { name: 'Pictures', does: 'Reads photos, scans and screens', note: 'Pictures can show anything, so they never leave our machines.' },
  speech: { name: 'Speech', does: 'Turns what you say into text', note: 'Your voice is heard on our own machine only, and never kept.' },
  meaning: { name: 'Search by meaning', does: 'Finds notes that say the same in other words', note: 'An outside model is only asked about work content you allowed it.' },
  tricks: { name: 'Look for tricks', does: 'Reads text from outside for hidden orders', note: 'This one protects you, so it cannot be switched off.' },
}
export interface SideView { side: Side; name: string; does: string; note: string; /** Null: our own machines, the usual way. */ chosen: string | null; /** Who does it now. */ now: string; canBeOff: boolean; /** False: no part of Forge asks for it yet. */ ready: boolean; options: Array<{ id: string; name: string; inside: boolean }> }
export type SideFailure = 'not-allowed' | 'no-such-model' | 'must-stay-on' | ModelNo

const target = (s: Side): string => `side:${s}`
async function chosenFor(q: Query, orgId: string, s: Side): Promise<string | null> {
  return (await q<{ modelId: string }>(`SELECT "modelId" FROM "CoworkerModelChoice" WHERE "organizationId" = $1 AND "userId" = '*' AND "target" = $2`, orgId, target(s)))[0]?.modelId ?? null
}
const may = (m: ListedModel, s: Side, label: Label): ModelNo | null => whyNotModel({ ...m, forYou: true }, { label, needs: [], picture: s === 'pictures' })

/** `own`: the job's model. It does the side work itself when it is on our machines and can. */
export async function sideModel(q: Query, who: { orgId: string; userId: string }, s: Exclude<Side, 'speech'>, a: { label: Label; own: string | null; now: Date }): Promise<{ modelId: string } | { no: 'side-off' | 'no-side-model' }> {
  const chosen = await chosenFor(q, who.orgId, s)
  if (chosen === OFF && !ALWAYS.includes(s)) return { no: 'side-off' }
  const all = await listModels(q, who)
  const fit = all.filter((m) => may(m, s, a.label) === null)
  const wanted = fit.find((m) => m.id === chosen)
  if (wanted) return { modelId: wanted.id }
  const inside = fit.filter((m) => m.isPrivate)
  const best = inside.find((m) => m.id === a.own) ?? inside.find((m) => offUntil(m, a.now) === null) ?? inside[0]
  return best ? { modelId: best.id } : { no: 'no-side-model' }
}
export const speechOn = async (q: Query, orgId: string): Promise<boolean> => (await chosenFor(q, orgId, 'speech')) !== OFF

/** The admin's settings for the four. */
export class SideSettings {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  list(who: Person): Promise<SideView[] | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const all = await listModels(q, who)
      return Promise.all(SIDES.map(async (s): Promise<SideView> => {
        const chosen = await chosenFor(q, who.orgId, s)
        const does = s === 'speech' ? null : await sideModel(q, who, s, { label: 'work', own: null, now: new Date(this.now()) })
        return {
          side: s, ...WORDS[s], chosen, canBeOff: !ALWAYS.includes(s), ready: READY.includes(s),
          now: chosen === OFF && !ALWAYS.includes(s) ? 'Switched off' : !does ? 'Our own speech program' : 'modelId' in does ? all.find((m) => m.id === does.modelId)!.name : 'Nobody: no model of ours can do it',
          options: NOT_LISTED.includes(s) ? [] : all.filter((m) => may(m, s, 'work') === null).map((m) => ({ id: m.id, name: m.name, inside: m.isPrivate })),
        }
      }))
    })
  }

  /** `modelId` null: back to our own machines. */
  set(who: Person, s: Side, modelId: string | null): Promise<{ ok: true } | { ok: false; why: SideFailure; words?: string }> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      if (modelId === OFF && ALWAYS.includes(s)) return { ok: false as const, why: 'must-stay-on' as const }
      if (modelId !== null && modelId !== OFF) {
        const m = NOT_LISTED.includes(s) ? undefined : (await listModels(q, who, modelId))[0]
        if (!m) return { ok: false as const, why: 'no-such-model' as const }
        const no = may(m, s, 'work')
        if (no) return { ok: false as const, why: no, words: WHY_NOT[no] }
      }
      const at = new Date(this.now())
      if (modelId === null) await q(`DELETE FROM "CoworkerModelChoice" WHERE "organizationId" = $1 AND "userId" = '*' AND "target" = $2`, who.orgId, target(s))
      else await q(`INSERT INTO "CoworkerModelChoice" ("organizationId","userId","target","modelId","setBy","setAt") VALUES ($1,'*',$2,$3,$4,$5::timestamptz) ON CONFLICT ("organizationId","userId","target") DO UPDATE SET "modelId" = EXCLUDED."modelId", "setBy" = EXCLUDED."setBy", "setAt" = EXCLUDED."setAt"`, who.orgId, target(s), modelId, who.userId, at.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'side-model-chosen', jobId: null, actorId: who.userId, summary: `${s}: ${modelId ?? 'our own'}` }, at)
      return { ok: true as const }
    })
  }
}

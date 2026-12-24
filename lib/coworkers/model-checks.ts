/**
 * "Check this model", for an admin: five small questions, each with its time and what came of it in plain words. The page
 * only writes the wish down; check-model.ts asks the questions. A model a firm added goes on
 * once all went well (model-passed.ts); no other setting is changed.
 */
import { askCheck, lastChecks } from './checks'
import type { CoworkerDb } from './db'
import type { Person } from './passkeys'
import { isAdmin } from './staff'

export const PARTS = ['plain', 'tools', 'long', 'size', 'picture'] as const
export type PartId = (typeof PARTS)[number]
/** `slow`: right, but people would wait long for it. `not-tried`: see the words for why. */
export interface PartResult { part: PartId; state: 'good' | 'slow' | 'bad' | 'not-tried'; words: string; ms: number | null; /** What the model said instead, plain text from outside. */ said: string | null }
export interface ModelChecked { ok: boolean; why: string | null; parts: PartResult[]; costMicros: number }
export const PART_NAMES: Readonly<Record<PartId, string>> = { plain: 'A short answer', tools: 'Using a tool', long: 'Reading a long text', size: 'How much it reads at once', picture: 'Looking at a picture' }

export interface ModelView { id: string; name: string; own: boolean; tools: boolean; pictures: boolean; reads: number; checking: boolean; last: { at: Date; ok: boolean; words: string; parts: Array<PartResult & { name: string }>; costMicros: number } | null }
interface Row { id: string; name: string; isPrivate: boolean; marks: string[]; contextTokens: number }
const LIST = `SELECT * FROM (SELECT DISTINCT ON ("id") * FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') ORDER BY "id", ("organizationId" = $1) DESC) m WHERE "removedAt" IS NULL AND ("enabled" OR "addedBy" IS NOT NULL)`

export const overall = (r: ModelChecked): string => {
  if (r.why === 'not-allowed') return 'Only an admin can check a model.'
  if (r.why) return 'The check could not be done. Try again later.'
  const bad = r.parts.filter((p) => p.state === 'bad')
  if (bad.length > 0) return `It has a problem: ${bad.map((p) => PART_NAMES[p.part].toLowerCase()).join(', ')}.`
  return r.parts.some((p) => p.state === 'slow') ? 'It works, but slowly.' : 'It works.'
}

export class ModelChecks {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}

  async list(who: Person): Promise<ModelView[]> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return []
      const rows = await q<Row>(`${LIST} ORDER BY "isPrivate" DESC, "name"`, who.orgId)
      const { done, open } = await lastChecks(q, who.orgId, 'model')
      return rows.map((m) => {
        const last = done.get(m.id)
        const r = last?.result as ModelChecked | undefined
        return { id: m.id, name: m.name, own: m.isPrivate, tools: m.marks.includes('tools'), pictures: m.marks.includes('pictures'), reads: m.contextTokens, checking: open.has(m.id), last: last && r ? { at: last.at, ok: r.ok, words: overall(r), parts: (r.parts ?? []).map((p) => ({ ...p, name: PART_NAMES[p.part] })), costMicros: r.costMicros ?? 0 } : null }
      })
    })
  }

  async ask(who: Person, modelId: string): Promise<{ ok: true } | { ok: false; why: 'not-allowed' | 'not-found' }> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
      if ((await q(`${LIST} AND "id" = $2`, who.orgId, modelId)).length === 0) return { ok: false, why: 'not-found' }
      await askCheck(q, who, 'model', modelId, new Date((this.cfg.now ?? Date.now)()))
      return { ok: true }
    })
  }
}

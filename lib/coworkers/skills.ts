/**
 * Skills (F24, F16): written ways of working. Twenty come with Forge; a person writes, brings in or saves their own; an
 * admin shares them with the firm. A skill is only a method. It gives no tool and no permission: the gate decides as always.
 */
import type { CoworkerDb, Query } from './db'
import { labelOfTyped, labelRank, type Label } from './labels'
import { Notes, type NoteFailure, type NoteResult } from './notes'
import type { Person } from './passkeys'
import { BUILT_IN, builtIn } from './skills-list'

export interface Skill { id: string; name: string; useWhen: string; steps: string; from: 'forge' | 'me' | 'firm'; coworker: string | null; fromOutside: boolean; label: Label }
export type SkillFailure = NoteFailure | 'holds-private-details'

const labelOf = (text: string): Label => { const l = labelOfTyped(text); return labelRank(l) > labelRank('work') ? l : 'work' }

export class Skills {
  readonly own: Notes
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.own = new Notes({ ...cfg, kind: 'skill' }) }

  /** Forge's, this person's and the firm's, best match first. */
  async find(who: Person, words: string): Promise<Skill[]> {
    const own = await this.own.search({ ...who, projectId: null }, ['me', 'firm'], words)
    const want = words.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2)
    const hits = (s: string): number => want.filter((w) => s.includes(w)).length
    const forge = BUILT_IN.map((s) => ({ s, n: hits(`${s.name} ${s.useWhen}`.toLowerCase()) * 2 + hits(s.steps.toLowerCase()) })).filter((x) => want.length === 0 || x.n > 0).sort((a, b) => b.n - a.n)
    return [
      ...own.map((n): Skill => ({ id: n.id, name: n.topic, useWhen: n.useWhen ?? '', steps: n.text, from: n.scope === 'firm' ? 'firm' : 'me', coworker: null, fromOutside: n.fromOutside, label: labelOf(n.text) })),
      ...forge.map(({ s }) => forgeSkill(s.id)!),
    ]
  }

  /** A person's own skill, or the firm's. Anyone may suggest one for the firm; an admin decides. */
  async write(who: Person, a: { scope: 'me' | 'firm'; name: string; useWhen: string; steps: string }): Promise<NoteResult> {
    const note = { scope: a.scope, projectId: null, topic: a.name, useWhen: a.useWhen, text: a.steps }
    return a.scope === 'firm' && !(await this.own.isAdmin(who)) ? this.own.suggest(who, note) : this.own.write(who, note)
  }

  /** What a coworker writes down from a job. Always waits for the person, and never carries that job's private details. */
  async fromCoworker(who: Person & { jobId: string }, a: { name: string; useWhen: string; steps: string }): Promise<NoteResult | { ok: false; why: SkillFailure }> {
    const text = `${a.name}\n${a.useWhen}\n${a.steps}`
    if (labelOfTyped(text) === 'private' || (await this.cfg.db.tx((q) => namesIn(q, who.orgId, text)))) return { ok: false, why: 'holds-private-details' }
    return this.own.fromCoworker(who, { scope: 'me', projectId: null, topic: a.name, useWhen: a.useWhen, text: a.steps, source: null })
  }
}

const forgeSkill = (id: string): Skill | null => {
  const s = builtIn(id)
  return s && { id: s.id, name: s.name, useWhen: s.useWhen, steps: s.steps, from: 'forge', coworker: s.coworker, fromOutside: false, label: 'public' }
}

/** One accepted skill this person may use. */
export async function skillFor(q: Query, who: Person, id: string): Promise<Skill | null> {
  const forge = forgeSkill(id)
  if (forge) return forge
  const [n] = await q<{ topic: string; text: string; useWhen: string; scope: string; fromOutside: boolean }>(
    `SELECT * FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $3 AND "kind" = 'skill' AND "status" = 'kept' AND ("scope" = 'firm' OR ("scope" = 'me' AND "userId" = $2))`, who.orgId, who.userId, id)
  return n ? { id, name: n.topic, useWhen: n.useWhen, steps: n.text, from: n.scope === 'firm' ? 'firm' : 'me', coworker: null, fromOutside: n.fromOutside, label: labelOf(n.text) } : null
}

/** Names of this firm's projects and people: a method that needs them is about one job, not a way of working. */
async function namesIn(q: Query, orgId: string, text: string): Promise<boolean> {
  const rows = await q(
    `SELECT 1 AS x FROM (SELECT "name" FROM "Project" WHERE "organizationId" = $1 UNION SELECT "name" FROM "User" WHERE "organizationId" = $1) n
     WHERE length(trim(n."name")) > 3 AND strpos(' ' || regexp_replace(lower($2), '[^[:alnum:]]+', ' ', 'g') || ' ', ' ' || trim(regexp_replace(lower(n."name"), '[^[:alnum:]]+', ' ', 'g')) || ' ') > 0 LIMIT 1`, orgId, text)
  return rows.length > 0
}

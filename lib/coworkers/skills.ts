/**
 * Skills (F24, F16): written ways of working. Twenty come with Forge; a person writes, brings in or saves their own; an
 * admin shares them with the firm. A skill is only a method. It gives no tool and no permission: the gate decides as always.
 */
import type { CoworkerDb, Query } from './db'
import { labelOfTyped, labelRank, type Label } from './labels'
import { Notes, type NoteFailure, type NoteResult } from './notes'
import type { Person } from './passkeys'
import { chooseSkills } from './skill-choose'
import { tellOpenJobs } from './skill-news'
import { BUILT_IN, builtIn } from './skills-list'

/** in-use: a person wrote it, or it proved itself. on-trial: a coworker wrote it and it has not proved itself yet. */
export type SkillState = 'in-use' | 'on-trial' | 'off'
export interface Skill {
  /** The version in use. Changes with every version. */
  id: string
  /** The skill itself, whatever its version. */
  skillId: string
  name: string; useWhen: string; steps: string; says: readonly string[]; from: 'forge' | 'me' | 'firm'; coworker: string | null; uses: readonly string[]; state: SkillState; fromOutside: boolean; label: Label
}
export type SkillFailure = NoteFailure | 'holds-private-details' | 'too-many-phrases' | 'lost-too-much'

export const MAX_SAYS = 8
const MAX_PHRASE = 80
/** A person has at most 300 of their own; the firm's are looked at newest first. */
const MOST = 1000

const labelOf = (text: string): Label => { const l = labelOfTyped(text); return labelRank(l) > labelRank('work') ? l : 'work' }

export interface SkillInput { name: string; useWhen: string; steps: string; /** What people say when they want it. */ says?: readonly string[]; /** Why it was changed, in a few words. */ why?: string | null }

/** Clean phrases, each once; null when there are too many or one is too long. */
export function phrases(says: readonly string[] | undefined): string[] | null {
  const clean = [...new Map((says ?? []).map((p) => p.normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim()).filter((p) => p !== '').map((p) => [p.toLowerCase(), p] as const)).values()]
  return clean.length > MAX_SAYS || clean.some((p) => p.length > MAX_PHRASE) ? null : clean
}

/** Whatever way one of the person's skills comes into use, their open jobs hear it. */
function withNews(own: Notes, o: { db: CoworkerDb; now?: () => number }): Notes {
  const told = async (who: Person, r: NoteResult): Promise<NoteResult> => {
    if (r.ok && r.status === 'kept') await o.db.tx(async (q) => { const s = await skillFor(q, who, r.id); if (s) await tellOpenJobs(q, who, s, new Date((o.now ?? Date.now)())) })
    return r
  }
  const [write, answer] = [own.write.bind(own), own.answer.bind(own)]
  own.write = async (who, a) => told(who, await write(who, a))
  own.answer = async (who, id, yes, seen) => told(who, await answer(who, id, yes, seen))
  return own
}

export class Skills {
  readonly own: Notes
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.own = withNews(new Notes({ ...cfg, kind: 'skill' }), cfg) }

  /** What this person may use, best fit first. With no words: all of them, their own first. */
  async find(who: Person, words: string): Promise<Skill[]> {
    const all = await this.cfg.db.tx((q) => skillsFor(q, who))
    const want = words.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2)
    if (want.length === 0) return all
    const best = chooseSkills(words, all, 8).map((c) => c.skill)
    // Then those that only share a word: someone searching has seen that the first list did not help.
    const hits = (s: string): number => want.filter((w) => s.includes(w)).length
    const rest = all.filter((s) => !best.includes(s)).map((s) => ({ s, n: hits(`${s.name} ${s.useWhen}`.toLowerCase()) * 2 + hits(s.steps.toLowerCase()) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)
    return [...best, ...rest.map((x) => x.s)]
  }

  /** A person's own skill, or the firm's. Anyone may suggest one for the firm; an admin decides. */
  async write(who: Person, a: SkillInput & { scope: 'me' | 'firm' }): Promise<NoteResult | { ok: false; why: SkillFailure }> {
    const says = phrases(a.says ?? (await this.saysOf(who, a)))
    if (!says) return { ok: false, why: 'too-many-phrases' }
    const note = { scope: a.scope, projectId: null, topic: a.name, useWhen: a.useWhen, text: a.steps }
    const r = await (a.scope === 'firm' && !(await this.own.isAdmin(who)) ? this.own.suggest(who, note) : this.own.write(who, note))
    if (r.ok) await this.dress(who, r.id, says, a.why ?? null)
    return r
  }

  /** What a coworker writes down from a job. Always waits for the person, and never carries that job's private details. */
  async fromCoworker(who: Person & { jobId: string }, a: SkillInput): Promise<NoteResult | { ok: false; why: SkillFailure }> {
    const says = phrases(a.says)
    if (!says) return { ok: false, why: 'too-many-phrases' }
    const text = [a.name, a.useWhen, a.steps, a.why ?? '', ...says].join('\n')
    if (labelOfTyped(text) === 'private' || (await this.cfg.db.tx((q) => namesIn(q, who.orgId, text)))) return { ok: false, why: 'holds-private-details' }
    const r = await this.own.fromCoworker(who, { scope: 'me', projectId: null, topic: a.name, useWhen: a.useWhen, text: a.steps, source: null })
    if (r.ok) await this.dress(who, r.id, says, a.why ?? null)
    return r
  }

  /** Who changes only the steps keeps the words the skill is found by. */
  private async saysOf(who: Person, a: { scope: 'me' | 'firm'; name: string }): Promise<string[]> {
    const [s] = await this.cfg.db.tx((q) => q<{ says: string[] }>(
      `SELECT s."says" FROM "CoworkerSkill" s JOIN "CoworkerNote" n ON n."id" = s."noteId" AND n."organizationId" = s."organizationId" AND n."status" = 'kept'
       WHERE s."organizationId" = $1 AND s."scope" = $2 AND s."topic" = lower(btrim($3)) AND ($2 = 'firm' OR s."userId" = $4)`, who.orgId, a.scope, a.name, who.userId))
    return s?.says ?? []
  }

  private async dress(who: Person, noteId: string, says: readonly string[], why: string | null): Promise<void> {
    if (says.length === 0 && !why) return
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerNote" SET "says" = $3::text[], "why" = $4 WHERE "organizationId" = $1 AND "id" = $2 AND "kind" = 'skill' AND "userId" = $5`, who.orgId, noteId, [...says], why?.replace(/\s+/g, ' ').trim().slice(0, 300) || null, who.userId))
  }
}

export const forgeSkill = (id: string): Skill | null => {
  const s = builtIn(id)
  return s && { id: s.id, skillId: s.id, name: s.name, useWhen: s.useWhen, steps: s.steps, says: s.says, from: 'forge', coworker: s.coworker, uses: s.uses, state: 'in-use', fromOutside: false, label: 'public' }
}

interface OwnRow { id: string; skillId: string; topic: string; text: string; useWhen: string | null; scope: string; says: string[]; state: SkillState; fromOutside: boolean }
const ownSkill = (n: OwnRow): Skill => ({ id: n.id, skillId: n.skillId, name: n.topic, useWhen: n.useWhen ?? '', steps: n.text, says: n.says, from: n.scope === 'firm' ? 'firm' : 'me', coworker: null, uses: [], state: n.state, fromOutside: n.fromOutside, label: labelOf(`${n.topic}\n${n.useWhen ?? ''}\n${n.text}`) })
const OWN = `SELECT n."id", n."topic", n."text", n."useWhen", n."scope", n."fromOutside", s."id" AS "skillId", s."says", s."state" FROM "CoworkerNote" n JOIN "CoworkerSkill" s ON s."organizationId" = n."organizationId" AND s."noteId" = n."id"
  WHERE n."organizationId" = $1 AND n."kind" = 'skill' AND n."status" = 'kept' AND (n."scope" = 'firm' OR (n."scope" = 'me' AND n."userId" = $2))`

/** All this person may use. When names are the same, their own comes before the firm's, and the firm's before Forge's. */
export async function skillsFor(q: Query, who: Person): Promise<Skill[]> {
  const own = (await q<OwnRow>(`${OWN} ORDER BY (n."scope" = 'me') DESC, n."changedAt" DESC, n."id" LIMIT ${MOST}`, who.orgId, who.userId)).map(ownSkill)
  const all = [...own, ...BUILT_IN.map((s) => forgeSkill(s.id)!)]
  const first = new Map<string, Skill>()
  for (const s of all) if (!first.has(s.name.toLowerCase())) first.set(s.name.toLowerCase(), s)
  return [...first.values()]
}

/** One accepted skill this person may use. */
export async function skillFor(q: Query, who: Person, id: string): Promise<Skill | null> {
  const forge = forgeSkill(id)
  if (forge) return forge
  const [n] = await q<OwnRow>(`${OWN} AND n."id" = $3`, who.orgId, who.userId, id)
  return n ? ownSkill(n) : null
}

/** Names of this firm's projects and people: a method that needs them is about one job, not a way of working. */
export async function namesIn(q: Query, orgId: string, text: string): Promise<boolean> {
  const rows = await q(
    `SELECT 1 AS x FROM (SELECT "name" FROM "Project" WHERE "organizationId" = $1 UNION SELECT "name" FROM "User" WHERE "organizationId" = $1) n
     WHERE length(trim(n."name")) > 3 AND strpos(' ' || regexp_replace(lower($2), '[^[:alnum:]]+', ' ', 'g') || ' ', ' ' || trim(regexp_replace(lower(n."name"), '[^[:alnum:]]+', ' ', 'g')) || ' ') > 0 LIMIT 1`, orgId, text)
  return rows.length > 0
}
